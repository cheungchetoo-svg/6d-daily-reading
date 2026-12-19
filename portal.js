/* === Class 6D Private Server-Gated Daily Reading Portal (v3.0) ===
 * Zero passages, zero answer keys, and zero student names exist in this file.
 * All passages and results are authenticated per student on the server.
 */
(function () {
  "use strict";

  const API_URL = "https://script.google.com/macros/s/AKfycbzBOlPfJiuppgeAYwZbQapX60-Sbu0Dpluw375SGiewZyCj_Qra7A4EKcHAqsjpAhgpCg/exec";
  const SESSION_STORE_KEY = "hcy_6d_dr_session_v3";
  const BRIDGE_STORE_KEY = "hcy_6d_dr_bridge_v3";
  const PREFS_STORE_KEY = "hcy_6d_dr_prefs_v3";

  // Populate 6D01..6D35 in the Sign-In form
  const loginSeatSel = document.getElementById("login-seat");
  for (let i = 1; i <= 35; i++) {
    const seat = "6D" + String(i).padStart(2, "0");
    const opt = document.createElement("option");
    opt.value = seat;
    opt.textContent = seat;
    loginSeatSel.appendChild(opt);
  }

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_STORE_KEY) || "{}") || {};
      return {
        fontSize: p.fontSize || "md",
        hideZh: !!p.hideZh
      };
    } catch (_) {
      return { fontSize: "md", hideZh: false };
    }
  }
  function savePrefs(p) {
    try { localStorage.setItem(PREFS_STORE_KEY, JSON.stringify(p)); } catch (_) {}
  }

  function loadTabSession() {
    try {
      const tab = JSON.parse(sessionStorage.getItem(SESSION_STORE_KEY) || "null");
      if (tab && tab.seat && tab.sessionToken) return tab;
      const br = JSON.parse(localStorage.getItem(BRIDGE_STORE_KEY) || "null");
      if (br && br.seat && br.sessionToken) return { seat: br.seat, sessionToken: br.sessionToken };
      return null;
    } catch (_) {
      return null;
    }
  }
  function saveTabSession(obj) {
    try {
      if (!obj) {
        sessionStorage.removeItem(SESSION_STORE_KEY);
        localStorage.removeItem(BRIDGE_STORE_KEY);
      } else {
        sessionStorage.setItem(SESSION_STORE_KEY, JSON.stringify(obj));
        localStorage.setItem(BRIDGE_STORE_KEY, JSON.stringify({
          seat: obj.seat,
          sessionToken: obj.sessionToken,
          updatedAt: Date.now()
        }));
      }
    } catch (_) {}
  }

  let prefs = loadPrefs();
  let authSession = null; // { seat, sessionToken }
  let portalData = null;  // { student, todayPack, catchupPack, myCompleted, activePack }
  let currentPack = null;
  let answersState = {};
  let isSubmitted = false;
  let isSelfTestRetry = false;
  let highlightedWord = "";
  let packStartTime = Date.now();

  const loadingCard = document.getElementById("loading-card");
  const loadingTitle = document.getElementById("loading-title");
  const loginCard = document.getElementById("login-card");
  const authErrorBox = document.getElementById("auth-error-box");
  const readerShell = document.getElementById("reader-shell");
  const topUserControls = document.getElementById("top-user-controls");

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shortTitle(str, maxLen) {
    const s = String(str || "").trim();
    if (s.length <= maxLen) return s;
    const cut = s.slice(0, maxLen).replace(/[\s,:;—-]+\S*$/, "");
    return (cut.length >= 10 ? cut : s.slice(0, maxLen)).replace(/[\s,:;—-]+$/, "") + "…";
  }

  function speakText(txt) {
    try {
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(txt);
      u.lang = "en-GB";
      u.rate = 0.94;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  function showLoading(msg) {
    loadingTitle.textContent = msg || "Opening your personal reading…";
    loadingCard.classList.remove("hidden");
    loginCard.classList.add("hidden");
    readerShell.classList.add("hidden");
  }

  function showLoginGate(errorMsg, prefillSeat) {
    loadingCard.classList.add("hidden");
    readerShell.classList.add("hidden");
    topUserControls.classList.add("hidden");
    loginCard.classList.remove("hidden");
    if (prefillSeat && /^6D(0[1-9]|[12][0-9]|3[0-5])$/.test(prefillSeat)) {
      loginSeatSel.value = prefillSeat;
    }
    if (errorMsg) {
      authErrorBox.textContent = errorMsg;
      authErrorBox.classList.remove("hidden");
    } else {
      authErrorBox.textContent = "";
      authErrorBox.classList.add("hidden");
    }
  }

  async function apiPost(payload) {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    return await res.json();
  }

  function renderHeaderAndNav() {
    const stu = portalData.student;
    topUserControls.classList.remove("hidden");
    document.getElementById("user-badge").textContent = `👤 ${stu.name} (${stu.seat})`;
    document.getElementById("streak-badge").textContent = `🔥 Streak: ${stu.streakGood}`;
    document.getElementById("done-badge").textContent = `📚 Completed: ${stu.completedCount} / ${stu.totalPool}`;

    const tabsHost = document.getElementById("assigned-tabs");
    tabsHost.innerHTML = "";

    if (portalData.todayPack) {
      const tp = portalData.todayPack;
      const b1 = document.createElement("button");
      b1.type = "button";
      const isCur = currentPack && currentPack.packId === tp.packId;
      b1.className = "pill-btn" + (isCur ? " active-tab" : " secondary");
      b1.textContent = `${tp.completed ? "✅ " : "📖 "}Today: ${tp.packId} · ${shortTitle(tp.titleEn, 30)}`;
      b1.onclick = () => switchTargetPack(tp.packId);
      tabsHost.appendChild(b1);
    }

    if (portalData.catchupPack && (!portalData.todayPack || portalData.catchupPack.packId !== portalData.todayPack.packId)) {
      const cp = portalData.catchupPack;
      const b2 = document.createElement("button");
      b2.type = "button";
      const isCur = currentPack && currentPack.packId === cp.packId;
      b2.className = "pill-btn" + (isCur ? " teal" : " secondary");
      b2.textContent = `${cp.completed ? "✅ " : "📌 "}Catch-up: ${cp.packId} · ${shortTitle(cp.titleEn, 26)}`;
      b2.onclick = () => switchTargetPack(cp.packId);
      tabsHost.appendChild(b2);
    }

    const myCompBtn = document.getElementById("my-completed-btn");
    const compList = portalData.myCompleted || [];
    myCompBtn.textContent = `📚 My Completed Revision (${compList.length}) ▾`;
    renderCompletedDrawer(compList);
  }

  function renderCompletedDrawer(compList) {
    const grid = document.getElementById("completed-grid");
    grid.innerHTML = "";
    if (!compList.length) {
      grid.innerHTML = `<div style="padding:12px;color:#64748b;font-weight:700;font-size:0.9rem">Once you submit your daily reading, your completed passages and full answer explanations will appear here for exam revision!</div>`;
      return;
    }
    compList.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isCur = currentPack && currentPack.packId === item.packId;
      btn.className = "completed-tile" + (isCur ? " current" : "");
      btn.innerHTML =
        `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%">` +
          `<span style="font-weight:900;font-size:0.82rem;color:#1b1d4d">${esc(item.packId)} · ${esc((item.category || "").toUpperCase())}</span>` +
          `<span class="dr-diff-pill ${esc(item.difficulty)}">${esc(item.difficulty)}</span>` +
        `</div>` +
        `<div style="font-weight:900;font-size:0.9rem;color:#0f172a;line-height:1.3">${esc(item.titleEn)}</div>` +
        `<div style="font-size:0.78rem;font-weight:900;color:#15803d">✓ Score: ${item.scorePct}% (${item.correctCount}/${item.totalQ})${item.date ? " · " + esc(item.date) : ""}</div>`;
      btn.onclick = () => {
        document.getElementById("completed-drawer").classList.add("hidden");
        switchTargetPack(item.packId);
      };
      grid.appendChild(btn);
    });
  }

  function formatParagraphHtml(text, wordToHighlight) {
    let safe = esc(text);
    if (wordToHighlight) {
      const cleanW = wordToHighlight.replace(/[^a-zA-Z0-9 -]/g, "").trim();
      if (cleanW.length >= 3) {
        const stem = cleanW.replace(/(e|s|es|ing|ed)$/i, "");
        const pat = stem.length >= 3 ? `\\b(${stem}[a-zA-Z]*)\\b` : `\\b(${cleanW})\\b`;
        try {
          safe = safe.replace(new RegExp(pat, "gi"), '<mark class="dr-kw-hl">$1</mark>');
        } catch (_) {}
      }
    }
    return safe;
  }

  function spotlightParagraph(paraNum) {
    const pane = document.getElementById("dr-reading-pane");
    pane.querySelectorAll(".dr-para").forEach((el) => el.classList.remove("spotlight"));
    const target = document.getElementById(`dr-para-${paraNum}`);
    if (target) {
      target.classList.add("spotlight");
      target.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function renderParagraphsOnly(pack) {
    const pHost = document.getElementById("dr-passage-body");
    pHost.className = "dr-passage-body" + (prefs.fontSize === "sm" ? " size-sm" : prefs.fontSize === "lg" ? " size-lg" : "");
    pHost.innerHTML = "";
    (pack.paragraphs || []).forEach((para, idx) => {
      const pNum = idx + 1;
      const div = document.createElement("div");
      div.className = "dr-para";
      div.id = `dr-para-${pNum}`;
      div.innerHTML =
        `<span class="dr-para-num">[${pNum}]</span>` +
        `<span>${formatParagraphHtml(para, highlightedWord)}</span>` +
        `<button type="button" class="dr-para-speak" title="Listen to Paragraph [${pNum}]">🔊 Listen</button>`;
      div.querySelector(".dr-para-speak").onclick = (e) => {
        e.stopPropagation();
        speakText(para);
      };
      pHost.appendChild(div);
    });
  }

  function renderPassagePane(pack) {
    const wordCount = (pack.paragraphs || []).join(" ").split(/\s+/).filter(Boolean).length;
    document.getElementById("dr-pack-badge").textContent = `${pack.packId}${pack.series ? " · " + pack.series : ""}`;
    const diffEl = document.getElementById("dr-diff-badge");
    diffEl.textContent = pack.difficulty || "Mid";
    diffEl.className = "dr-diff-pill " + (pack.difficulty || "Mid");
    document.getElementById("dr-word-count").textContent = `${wordCount} words`;
    document.getElementById("dr-title-en").textContent = pack.titleEn || pack.packId;
    document.getElementById("dr-title-cn").textContent = pack.titleCn || "";

    const vBox = document.getElementById("dr-vocab-box");
    vBox.classList.toggle("hide-zh", !!prefs.hideZh);
    document.getElementById("dr-toggle-zh").textContent = prefs.hideZh ? "👁️ Show 中文" : "👁️ Hide 中文";
    const vGrid = document.getElementById("dr-vocab-grid");
    vGrid.innerHTML = "";
    (pack.vocab || []).forEach((v) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dr-vocab-card";
      btn.innerHTML =
        `<div class="dr-vocab-word-line"><span>🔊 ${esc(v.word)}</span><span class="dr-vocab-pos">${esc(v.pos || "")}</span></div>` +
        `<div class="dr-vocab-def">${esc(v.def || "")}</div>` +
        `<div class="dr-vocab-zh">${esc(v.zh || "")}</div>`;
      btn.onclick = () => {
        speakText(v.word);
        highlightedWord = highlightedWord === v.word ? "" : v.word;
        renderParagraphsOnly(pack);
      };
      vGrid.appendChild(btn);
    });

    renderParagraphsOnly(pack);
    document.getElementById("dr-source-note").textContent = pack.source || "每日一篇 Mr Cheung 版 · Class 6D Reading Comprehension";
  }

  function buildDictionaryBoxHtml(q) {
    const head = esc(q.headword || q.targetWord || "");
    const entries = q.dictEntries || [];
    let html = '<div class="dr-dict-box">';
    let lastPos = "";
    entries.forEach((ent) => {
      if (ent.pos !== lastPos) {
        lastPos = ent.pos;
        html += `<div class="dr-dict-pos-head"><strong>${head}</strong> <em>${esc(ent.pos)}</em></div>`;
      }
      html += `<div class="dr-dict-sense">${esc(ent.num)}. ${esc(ent.def)}</div>`;
      html += `<div class="dr-dict-example">‘${esc(ent.example)}’</div>`;
    });
    html += "</div>";
    return html;
  }

  function updateProgressUI(pack) {
    const gradable = (pack.questions || []).filter((q) => q.type !== "opinion");
    if (pack.reviewMode && !isSelfTestRetry) {
      document.getElementById("dr-ans-readout").textContent = `Revision Mode · ${gradable.length} Graded Questions with Explanations`;
      document.getElementById("dr-prog-fg").style.width = "100%";
      return;
    }
    let answered = 0;
    gradable.forEach((q) => {
      const qi = pack.questions.indexOf(q);
      const val = answersState[qi];
      if (q.type === "short_kw") {
        if (val && String(val).trim().length >= 2) answered++;
      } else if (typeof val === "number") {
        answered++;
      }
    });
    const pct = gradable.length ? Math.round((answered / gradable.length) * 100) : 0;
    document.getElementById("dr-ans-readout").textContent = `Graded Questions Answered: ${answered} / ${gradable.length}`;
    document.getElementById("dr-prog-fg").style.width = pct + "%";
  }

  function renderQuizPane(pack) {
    const host = document.getElementById("dr-questions-host");
    host.innerHTML = "";
    const letters = ["A", "B", "C", "D"];
    const inReview = !!(pack.reviewMode && !isSelfTestRetry);
    const savedAns = (inReview && pack.myRecord && pack.myRecord.answers) ? pack.myRecord.answers : null;

    const revBanner = document.getElementById("revision-banner");
    if (inReview) {
      const rec = pack.myRecord || {};
      revBanner.innerHTML =
        `<div>✅ <strong>Completed Passage Revision</strong>${rec.date ? " (" + esc(rec.date) + ")" : ""} · ` +
        (rec.scorePct != null ? `Your Official Score: <strong>${rec.scorePct}% (${rec.correctCount} / ${rec.totalQ})</strong>` : "Full Explanations Unlocked") +
        `</div>` +
        `<button type="button" id="self-test-retry-btn" class="ghost-btn">↺ Hide Answers &amp; Self-Test Again</button>`;
      revBanner.classList.remove("hidden");
      document.getElementById("self-test-retry-btn").onclick = () => {
        isSelfTestRetry = true;
        isSubmitted = false;
        answersState = {};
        packStartTime = Date.now();
        renderQuizPane(pack);
      };
    } else {
      revBanner.classList.add("hidden");
      revBanner.innerHTML = "";
    }

    (pack.questions || []).forEach((q, qi) => {
      const card = document.createElement("div");
      card.className = "dr-q-card";
      card.id = `dr-q-card-${qi}`;

      const tagClass = q.type === "dict_mcq"
        ? "dict"
        : (q.tag && q.tag.toLowerCase().includes("reference"))
          ? "ref"
          : q.type === "short_kw"
            ? "short"
            : q.type === "opinion"
              ? "bonus"
              : "";
      const tagText = q.type === "dict_mcq"
        ? "📖 Dictionary Skill"
        : q.type === "opinion"
          ? "💬 Personal Reflection (Bonus · 0 Penalty)"
          : (q.tag || "Comprehension");

      card.innerHTML =
        `<div class="dr-q-head">` +
          `<div class="dr-q-num-wrap">` +
            `<span class="dr-q-num">Q${qi + 1}</span>` +
            `<span class="dr-q-tag ${tagClass}">${esc(tagText)}</span>` +
          `</div>` +
          (q.para ? `<button type="button" class="dr-para-jump" data-para="${q.para}">📍 Para [${q.para}]</button>` : "") +
        `</div>` +
        `<div class="dr-q-prompt">${esc(q.prompt)}</div>`;

      const jumpBtn = card.querySelector(".dr-para-jump");
      if (jumpBtn) jumpBtn.onclick = () => spotlightParagraph(Number(jumpBtn.dataset.para));

      if (q.type === "dict_mcq") {
        card.insertAdjacentHTML("beforeend", buildDictionaryBoxHtml(q));
      }

      const exp = document.createElement("div");
      exp.className = "dr-q-explain";
      exp.id = `dr-q-exp-${qi}`;

      if (q.type === "mcq" || q.type === "dict_mcq") {
        const list = document.createElement("div");
        list.className = "dr-opt-list" + (q.type === "dict_mcq" ? " dict-horiz" : "");
        const prevChoice = savedAns && savedAns[String(qi)] !== undefined ? Number(savedAns[String(qi)]) : null;

        (q.options || []).forEach((optText, oi) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "dr-opt-btn";
          btn.dataset.oi = String(oi);
          btn.innerHTML = `<span class="dr-opt-letter">${letters[oi]}</span><span>${esc(optText)}</span>`;

          if (inReview) {
            btn.disabled = true;
            if (oi === q.correctAnswer) btn.classList.add("correct-reveal");
            else if (prevChoice !== null && oi === prevChoice && prevChoice !== q.correctAnswer) btn.classList.add("wrong-picked");
          } else {
            btn.onclick = () => {
              if (isSubmitted) return;
              answersState[qi] = oi;
              card.classList.remove("missing-nudge");
              card.classList.add("answered");
              list.querySelectorAll(".dr-opt-btn").forEach((b) => {
                b.classList.toggle("selected", Number(b.dataset.oi) === oi);
              });
              updateProgressUI(pack);
            };
          }
          list.appendChild(btn);
        });
        card.appendChild(list);

        if (inReview) {
          const wasWrong = (prevChoice !== null && prevChoice !== q.correctAnswer);
          card.classList.add(wasWrong ? "graded-no" : "graded-ok");
          exp.innerHTML = `<span style="color:#15803d">✓ Correct Answer: ${letters[q.correctAnswer] || ""}.</span> ${esc(q.explain || "")}`;
          exp.classList.add("show");
        }
      } else if (q.type === "short_kw") {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "dr-text-input";
        inp.placeholder = "Write 1–2 complete sentences (or key idea from the passage)…";
        inp.autocomplete = "off";
        if (inReview) {
          inp.disabled = true;
          inp.value = (pack.myRecord && pack.myRecord.shortAnswer) || "";
          card.classList.add("graded-ok");
          exp.innerHTML =
            `<div><strong>Model Answer:</strong> ${esc(q.modelAnswer || "")}</div>` +
            (q.explain ? `<div style="margin-top:4px;color:#475569">${esc(q.explain)}</div>` : "");
          exp.classList.add("show");
        } else {
          inp.oninput = () => {
            if (isSubmitted) return;
            answersState[qi] = inp.value;
            card.classList.remove("missing-nudge");
            card.classList.toggle("answered", inp.value.trim().length >= 2);
            updateProgressUI(pack);
          };
        }
        card.appendChild(inp);
      } else if (q.type === "opinion") {
        const starters = ["In my opinion, ", "I think this is important because ", "For example, students can "];
        const sRow = document.createElement("div");
        sRow.className = "dr-starter-row";
        const ta = document.createElement("textarea");
        ta.className = "dr-textarea";
        ta.placeholder = "Share your view in 2–4 sentences (Bonus reflection — saved for Mr Cheung, never deducts from your score %!)…";

        if (inReview) {
          ta.disabled = true;
          ta.value = (pack.myRecord && pack.myRecord.opinionText) || "";
          card.classList.add("graded-ok");
          if (ta.value) {
            exp.innerHTML = `<span style="color:#15803d">🌟 Your saved personal reflection.</span>`;
            exp.classList.add("show");
          }
        } else {
          starters.forEach((st) => {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "dr-starter-chip";
            chip.textContent = "+ " + st.trim();
            chip.onclick = () => {
              if (isSubmitted) return;
              ta.value = (ta.value ? ta.value.trimEnd() + " " : "") + st;
              answersState[qi] = ta.value;
              ta.focus();
            };
            sRow.appendChild(chip);
          });
          ta.oninput = () => { answersState[qi] = ta.value; };
          card.appendChild(sRow);
        }
        card.appendChild(ta);
      }

      card.appendChild(exp);
      host.appendChild(card);
    });

    updateProgressUI(pack);
    const submitBtn = document.getElementById("dr-submit-btn");
    const banner = document.getElementById("dr-result-banner");
    banner.className = "dr-result-banner";
    banner.innerHTML = "";

    if (inReview) {
      submitBtn.disabled = true;
      const rec = pack.myRecord || {};
      submitBtn.textContent = rec.scorePct != null
        ? `✓ Completed · Official Score: ${rec.scorePct}% (${rec.correctCount} / ${rec.totalQ})`
        : "✓ Completed · Revision Mode";
    } else {
      submitBtn.disabled = false;
      submitBtn.textContent = isSelfTestRetry
        ? "✓ Check My Self-Test Answers"
        : "✓ Submit & Check My Score";
    }
  }

  function mountActivePack(pack) {
    currentPack = pack;
    answersState = {};
    isSubmitted = false;
    isSelfTestRetry = false;
    highlightedWord = "";
    packStartTime = Date.now();
    loadingCard.classList.add("hidden");
    loginCard.classList.add("hidden");
    readerShell.classList.remove("hidden");
    renderHeaderAndNav();
    renderPassagePane(pack);
    renderQuizPane(pack);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function switchTargetPack(targetPackId) {
    if (!authSession || !targetPackId) return;
    showLoading(`Loading ${targetPackId}…`);
    try {
      const data = await apiPost({
        action: "session",
        seat: authSession.seat,
        sessionToken: authSession.sessionToken,
        targetPack: targetPackId
      });
      if (!data || !data.ok) {
        showLoginGate((data && data.message) || "🔒 Access Denied.", authSession.seat);
        return;
      }
      portalData = data;
      mountActivePack(data.activePack);
    } catch (err) {
      showLoginGate("Network error connecting to Reading Server. Please try again.", authSession.seat);
    }
  }

  async function submitCurrentAnswers() {
    const pack = currentPack;
    if (!pack || isSubmitted || (pack.reviewMode && !isSelfTestRetry)) return;

    for (let qi = 0; qi < pack.questions.length; qi++) {
      const q = pack.questions[qi];
      if (q.type === "opinion") continue;
      const val = answersState[qi];
      const missing = q.type === "short_kw"
        ? (!val || String(val).trim().length < 2)
        : (typeof val !== "number");
      if (missing) {
        const card = document.getElementById(`dr-q-card-${qi}`);
        if (card) {
          card.classList.add("missing-nudge");
          card.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
    }

    const submitBtn = document.getElementById("dr-submit-btn");
    submitBtn.disabled = true;
    submitBtn.textContent = "⏳ Grading & Saving Your Score to Mr Cheung's Sheet…";

    const timeSec = Math.max(5, Math.round((Date.now() - packStartTime) / 1000));
    try {
      const resp = await apiPost({
        action: "submit",
        seat: authSession.seat,
        sessionToken: authSession.sessionToken,
        packId: pack.packId,
        answers: answersState,
        timeSec: timeSec
      });
      if (!resp || !resp.ok) {
        submitBtn.disabled = false;
        submitBtn.textContent = "✓ Submit & Check My Score";
        alert((resp && resp.message) || "Could not submit answers. Please sign in again.");
        return;
      }

      isSubmitted = true;
      const letters = ["A", "B", "C", "D"];
      (resp.results || []).forEach((r) => {
        const card = document.getElementById(`dr-q-card-${r.qi}`);
        const exp = document.getElementById(`dr-q-exp-${r.qi}`);
        if (!card || !exp) return;

        if (r.type === "mcq" || r.type === "dict_mcq") {
          card.classList.add(r.isOk ? "graded-ok" : "graded-no");
          card.querySelectorAll(".dr-opt-btn").forEach((b) => {
            b.disabled = true;
            const oi = Number(b.dataset.oi);
            if (oi === r.correctAnswer) b.classList.add("correct-reveal");
            else if (oi === r.userVal && !r.isOk) b.classList.add("wrong-picked");
          });
          exp.innerHTML =
            (r.isOk
              ? `<span style="color:#15803d">✓ Correct!</span> `
              : `<span style="color:#c2410c">✗ Answer: ${letters[r.correctAnswer]}.</span> `) +
            esc(r.explain || "");
          exp.classList.add("show");
        } else if (r.type === "short_kw") {
          card.classList.add(r.isOk ? "graded-ok" : "graded-no");
          const inp = card.querySelector("input");
          if (inp) inp.disabled = true;
          exp.innerHTML =
            (r.isOk
              ? `<div style="color:#15803d">✓ Key idea matched (<em>${esc(r.matchedKw)}</em>)! +1 pt</div>`
              : `<div style="color:#c2410c">✗ Check the key detail in the passage:</div>`) +
            `<div style="margin-top:4px"><strong>Model Answer:</strong> ${esc(r.modelAnswer || "")}</div>` +
            (r.explain ? `<div style="margin-top:4px;color:#475569">${esc(r.explain)}</div>` : "");
          exp.classList.add("show");
        } else if (r.type === "opinion") {
          const ta = card.querySelector("textarea");
          if (ta) ta.disabled = true;
          card.classList.add("graded-ok");
          exp.innerHTML = r.userVal
            ? `<span style="color:#15803d">🌟 Great personal reflection! Recorded for Mr Cheung (0 penalty to your score %).</span>`
            : `<span style="color:#64748b">💡 Tip: Next time, try writing 2 sentences to practise your P.6 writing skills!</span>`;
          exp.classList.add("show");
        }
      });

      portalData.student.streakGood = resp.streakGood;
      portalData.student.completedCount = resp.completedCount;
      portalData.myCompleted = resp.myCompleted || portalData.myCompleted;
      if (portalData.todayPack && portalData.todayPack.packId === pack.packId) {
        portalData.todayPack.completed = true;
        portalData.todayPack.scorePct = resp.officialScorePct;
      }
      if (portalData.catchupPack && portalData.catchupPack.packId === pack.packId) {
        portalData.catchupPack.completed = true;
        portalData.catchupPack.scorePct = resp.officialScorePct;
      }
      renderHeaderAndNav();
      try {
        if (authSession && authSession.seat && authSession.sessionToken) {
          localStorage.setItem(BRIDGE_STORE_KEY, JSON.stringify({
            seat: authSession.seat,
            sessionToken: authSession.sessionToken,
            lastCompletedDate: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Hong_Kong" }),
            updatedAt: Date.now()
          }));
        }
      } catch (_) {}

      submitBtn.textContent = `✓ Submitted · ${resp.scorePct}% (${resp.correctCount} / ${resp.totalQ})`;
      const banner = document.getElementById("dr-result-banner");
      const badgeEmoji = resp.scorePct >= 80 ? "🏆🌟" : resp.scorePct >= 60 ? "👏✨" : "💪📖";
      const syncMsg = resp.officialScorePreserved
        ? `✅ Self-Test Complete! (Your first official recorded score of ${resp.officialScorePct}% is safely preserved in MasterScores.)`
        : `✅ Recorded to Mr Cheung's MasterScores! (Current Streak: ${resp.streakGood})`;

      let catchupCta = "";
      if (portalData.catchupPack && !portalData.catchupPack.completed && portalData.catchupPack.packId !== pack.packId) {
        catchupCta = `<button type="button" class="pill-btn teal" id="go-catchup-btn">📌 Open My Catch-up (${esc(portalData.catchupPack.packId)}) →</button>`;
      }

      banner.innerHTML =
        `<div style="font-size:1.16rem;font-weight:900;color:#1b1d4d;margin-bottom:4px">` +
          `${badgeEmoji} Score: ${resp.scorePct}% (${resp.correctCount} / ${resp.totalQ} Graded Items Correct)` +
        `</div>` +
        `<div style="font-size:0.86rem;font-weight:800;color:#15803d;margin-bottom:8px">${esc(syncMsg)}</div>` +
        `<div style="display:flex;flex-wrap:wrap;gap:8px">` +
          catchupCta +
          `<button type="button" class="pill-btn secondary" id="open-revision-drawer-btn">📚 View My Completed Revision (${resp.completedCount})</button>` +
        `</div>`;
      banner.classList.add("show");

      const goCatchup = document.getElementById("go-catchup-btn");
      if (goCatchup) goCatchup.onclick = () => switchTargetPack(portalData.catchupPack.packId);
      const openRev = document.getElementById("open-revision-drawer-btn");
      if (openRev) openRev.onclick = () => {
        document.getElementById("completed-drawer").classList.remove("hidden");
        document.getElementById("completed-drawer").scrollIntoView({ behavior: "smooth", block: "start" });
      };
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = "✓ Submit & Check My Score";
      alert("Network error while submitting. Please check your Wi-Fi and tap Submit again.");
    }
  }

  // Wire UI Events
  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const seat = loginSeatSel.value.trim().toUpperCase();
    const passcode = document.getElementById("login-passcode").value.trim().toUpperCase();
    if (!seat || !passcode) return;
    showLoading(`Signing in as ${seat}…`);
    try {
      const data = await apiPost({
        action: "session",
        seat: seat,
        passcode: passcode
      });
      if (!data || !data.ok) {
        showLoginGate((data && data.message) || "🔒 Incorrect Seat or Personal Passcode.", seat);
        return;
      }
      authSession = { seat: data.student.seat, sessionToken: data.sessionToken };
      saveTabSession(authSession);
      document.getElementById("login-passcode").value = "";
      portalData = data;
      mountActivePack(data.activePack);
    } catch (err) {
      showLoginGate("Could not reach Reading Server. Please check Wi-Fi and try again.", seat);
    }
  });

  document.getElementById("signout-btn").addEventListener("click", () => {
    authSession = null;
    portalData = null;
    currentPack = null;
    saveTabSession(null);
    try { history.replaceState(null, "", location.pathname); } catch (_) {}
    showLoginGate("");
  });

  document.getElementById("my-completed-btn").addEventListener("click", () => {
    document.getElementById("completed-drawer").classList.toggle("hidden");
  });
  document.getElementById("close-drawer-btn").addEventListener("click", () => {
    document.getElementById("completed-drawer").classList.add("hidden");
  });

  document.getElementById("layout-toggle-btn").addEventListener("click", (e) => {
    const ws = document.getElementById("dr-workspace");
    if (ws.classList.contains("force-stack")) {
      ws.classList.remove("force-stack");
      ws.classList.add("force-split");
      e.currentTarget.textContent = "◫ Split View";
    } else if (ws.classList.contains("force-split")) {
      ws.classList.remove("force-split");
      e.currentTarget.textContent = "◫ Auto Split";
    } else {
      ws.classList.add("force-stack");
      e.currentTarget.textContent = "▤ Stacked View";
    }
  });

  document.getElementById("dr-toggle-zh").addEventListener("click", () => {
    prefs.hideZh = !prefs.hideZh;
    savePrefs(prefs);
    document.getElementById("dr-vocab-box").classList.toggle("hide-zh", prefs.hideZh);
    document.getElementById("dr-toggle-zh").textContent = prefs.hideZh ? "👁️ Show 中文" : "👁️ Hide 中文";
  });

  document.querySelectorAll(".dr-font-btn[data-size]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.size === prefs.fontSize);
    btn.addEventListener("click", () => {
      prefs.fontSize = btn.dataset.size;
      savePrefs(prefs);
      document.querySelectorAll(".dr-font-btn[data-size]").forEach((b) => b.classList.toggle("active", b === btn));
      if (currentPack) renderParagraphsOnly(currentPack);
    });
  });

  document.getElementById("dr-submit-btn").addEventListener("click", submitCurrentAnswers);

  // Boot Flow:
  // 1) If URL has Magic Link params (?seat=...&pack=...&date=...&k=...) -> verify with server immediately!
  // 2) Else if sessionStorage has active tab session -> resume!
  // 3) Else -> show Private Login Gate!
  async function boot() {
    const params = new URLSearchParams(location.search);
    const urlSeat = (params.get("seat") || "").toUpperCase().trim();
    const urlPack = (params.get("pack") || "").toUpperCase().trim();
    const urlCatchup = (params.get("catchup") || "").toUpperCase().trim();
    const urlTarget = (params.get("targetPack") || "").toUpperCase().trim();
    const urlDate = (params.get("date") || "").trim();
    const urlK = (params.get("k") || "").trim();

    if (urlSeat || urlPack || urlK || urlTarget) {
      showLoading(`Verifying private reading link for ${urlSeat || "student"}…`);
      try {
        const data = await apiPost({
          action: "session",
          seat: urlSeat,
          pack: urlPack,
          targetPack: urlTarget || urlPack,
          date: urlDate,
          k: urlK
        });
        // Scrub query string from address bar so nearby classmates cannot copy token
        try { history.replaceState(null, "", location.pathname); } catch (_) {}

        if (!data || !data.ok) {
          saveTabSession(null);
          showLoginGate((data && data.message) || "🔒 Access Denied: Invalid or tampered reading link.", urlSeat);
          return;
        }

        // Extra anti-tampering check: if someone edited &catchup= in the URL to a pack not assigned to them!
        if (urlCatchup) {
          const validCatchup = data.catchupPack && data.catchupPack.packId === urlCatchup;
          const inCompleted = (data.myCompleted || []).some((c) => c.packId === urlCatchup);
          const isToday = data.todayPack && data.todayPack.packId === urlCatchup;
          if (!validCatchup && !inCompleted && !isToday) {
            saveTabSession(null);
            showLoginGate(`🔒 Access Denied: Passage ${urlCatchup} is not assigned to ${data.student.seat}.`, urlSeat);
            return;
          }
        }

        authSession = { seat: data.student.seat, sessionToken: data.sessionToken };
        saveTabSession(authSession);
        portalData = data;
        mountActivePack(data.activePack);
        return;
      } catch (err) {
        showLoginGate("Could not verify reading link. Please check your Wi-Fi and try again.", urlSeat);
        return;
      }
    }

    const saved = loadTabSession();
    if (saved && saved.seat && saved.sessionToken) {
      showLoading(`Resuming ${saved.seat} session…`);
      try {
        const data = await apiPost({
          action: "session",
          seat: saved.seat,
          sessionToken: saved.sessionToken
        });
        if (data && data.ok) {
          authSession = saved;
          portalData = data;
          mountActivePack(data.activePack);
          return;
        }
      } catch (_) {}
      saveTabSession(null);
    }

    showLoginGate("");
  }

  boot();
})();
