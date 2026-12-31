"use strict";
/* Muhib Clips — long video to short clips, fully in the browser. */

/* ---------- Pure helpers (also unit-tested in Node) ---------- */

function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}

function fmtSize(bytes) {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + " GB";
}

/* How many non-overlapping clips of clipLen fit in duration. */
function possibleClips(duration, clipLen) {
  if (!duration || !clipLen) return 0;
  if (duration <= clipLen) return 1;
  return Math.floor(duration / clipLen);
}

function mean(arr, a, b) {
  a = Math.max(0, a); b = Math.min(arr.length, b);
  if (b <= a) return 0;
  let s = 0; for (let i = a; i < b; i++) s += arr[i];
  return s / (b - a);
}
function peak(arr, a, b) {
  a = Math.max(0, a); b = Math.min(arr.length, b);
  let p = 0; for (let i = a; i < b; i++) if (arr[i] > p) p = arr[i];
  return p;
}
function variance(arr, a, b) {
  const m = mean(arr, a, b); let s = 0, n = 0;
  for (let i = Math.max(0, a); i < Math.min(arr.length, b); i++) { s += (arr[i] - m) * (arr[i] - m); n++; }
  return n ? Math.sqrt(s / n) : 0;
}
function silenceRatio(arr, a, b) {
  a = Math.max(0, a); b = Math.min(arr.length, b);
  if (b <= a) return 1;
  let quiet = 0; for (let i = a; i < b; i++) if (arr[i] < 0.06) quiet++;
  return quiet / (b - a);
}

/*
 * Score every possible window and pick the best segments.
 * energy/scene: per-second arrays normalised 0..1 (may be null).
 * mode: smart | energy | scene | even
 */
function pickSegments(opts) {
  const duration = opts.duration, clipLen = Math.min(opts.clipLen, duration);
  const count = Math.max(1, opts.count);
  const energy = opts.energy || new Array(Math.ceil(duration)).fill(0.5);
  const scene = opts.scene || new Array(Math.ceil(duration)).fill(0);
  const speech = opts.speech || null; // per-second 0..1 spoken-word density

  if (duration <= clipLen + 0.5) {
    return [{ start: 0, end: duration, score: 88 }];
  }
  if (opts.mode === "even") {
    const out = [], step = duration / count;
    for (let i = 0; i < count; i++) {
      const start = Math.min(i * step, duration - clipLen);
      out.push({ start: round1(start), end: round1(start + clipLen), score: scoreWindow(energy, scene, speech, start, clipLen, "smart") });
    }
    return dedupe(out);
  }

  const candidates = [];
  const lastStart = Math.floor(duration - clipLen);
  for (let start = 0; start <= lastStart; start += 1) {
    candidates.push({ start, end: start + clipLen, score: scoreWindow(energy, scene, speech, start, clipLen, opts.mode) });
  }
  candidates.sort((x, y) => y.score - x.score);

  const minGap = opts.overlap ? clipLen * 0.45 : clipLen;
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= count) break;
    if (picked.every(p => Math.abs(p.start - c.start) >= minGap)) picked.push(c);
  }
  // If strict spacing starved us (short video), relax and fill.
  if (picked.length < count) {
    for (const c of candidates) {
      if (picked.length >= count) break;
      if (picked.every(p => Math.abs(p.start - c.start) >= clipLen * 0.3)) picked.push(c);
    }
  }
  return picked.map(p => ({ start: round1(p.start), end: round1(p.end), score: p.score }));
}

function scoreWindow(energy, scene, speech, start, len, mode) {
  const a = Math.floor(start), b = Math.ceil(start + len);
  const eMean = mean(energy, a, b);
  const ePeak = peak(energy, a, b);
  const burst = Math.min(1, variance(energy, a, b) * 2.6);
  const hook = mean(energy, a, a + 3);           // strong first 3 seconds
  const sceneMean = mean(scene, a, b);
  const scenePeak = peak(scene, a, b);
  const silence = silenceRatio(energy, a, b);
  const talk = speech ? mean(speech, a, b) : 0;

  let raw;
  if (mode === "energy") raw = eMean * 0.55 + ePeak * 0.3 + hook * 0.15;
  else if (mode === "scene") raw = sceneMean * 0.45 + scenePeak * 0.3 + eMean * 0.25;
  else raw = eMean * 0.34 + ePeak * 0.16 + burst * 0.14 + hook * 0.14 + sceneMean * 0.12 + (speech ? talk * 0.10 : scenePeak * 0.10);
  raw -= silence * 0.22;
  // Map to a friendly 42..98 score so good clips read as good.
  return Math.round(Math.max(42, Math.min(98, 42 + raw * 68)));
}

function dedupe(list) {
  const seen = new Set(), out = [];
  for (const s of list) { const k = Math.round(s.start); if (!seen.has(k)) { seen.add(k); out.push(s); } }
  return out;
}
function round1(n) { return Math.round(n * 10) / 10; }

const HOOKS = {
  general: ["Wait for the end", "This part is gold", "Nobody expected this", "Watch till the last second", "The best moment", "This changed everything", "You will replay this", "Pure gold moment", "Do not skip this", "This is the highlight"],
  funny: ["Try not to laugh", "This broke everyone", "Funniest moment ever", "Wait for his reaction", "Comedy gold", "I cannot stop laughing", "The ending is crazy", "Full comedy scene", "This is too funny", "Laugh challenge"],
  horror: ["Do not watch alone", "The scariest part", "Something is behind him", "This gave me chills", "Wait for the sound", "Real horror moment", "Turn the lights off", "The twist is terrifying", "Nobody survived this", "Scariest scene"],
  gaming: ["Insane clutch moment", "Pro player move", "Nobody saw this coming", "Best play of the match", "1 HP and still won", "Crazy headshot", "This play broke the game", "Watch the last seconds", "Unbelievable win", "Pro level gameplay"],
  podcast: ["He said the truth", "This line hits hard", "Best advice ever", "Listen to this carefully", "The real secret", "This will change your mind", "Golden words", "Nobody talks about this", "Deep truth", "Worth every second"],
  islamic: ["Beautiful reminder", "Listen with your heart", "Golden words", "A reminder for everyone", "This touched my heart", "Share for reward", "Peaceful moment", "Important reminder", "Heart touching bayan", "May Allah bless you"],
  sports: ["Unbelievable moment", "Best shot ever", "The crowd went crazy", "Last second thriller", "Champion moment", "What a play", "History was made", "Nobody expected this win", "Pure class", "Match winning moment"]
};
const TAGS = {
  general: "#shorts #viral #trending #fyp #reels",
  funny: "#funny #comedy #shorts #viral #tryNotToLaugh",
  horror: "#horror #scary #shorts #viral #horrorstory",
  gaming: "#gaming #gameplay #shorts #viral #gamer",
  podcast: "#podcast #motivation #shorts #viral #deep",
  islamic: "#islamic #reminder #shorts #viral #deen",
  sports: "#sports #shorts #viral #trending #champion"
};
function hookTitle(category, index) {
  const list = HOOKS[category] || HOOKS.general;
  return list[index % list.length];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { fmtTime, fmtSize, possibleClips, pickSegments, scoreWindow, hookTitle };
}

/* ---------- Browser app ---------- */
if (typeof document !== "undefined") {
  const $ = id => document.getElementById(id);
  const state = {
    file: null, objectUrl: null, duration: 0, name: "", size: 0,
    clips: [], exporting: false, cancelExport: false, transcript: null
  };

  const els = {
    drop: $("dropZone"), file: $("fileInput"), link: $("linkInput"),
    info: $("videoInfo"), video: $("mainVideo"),
    clipLen: $("clipLen"), clipLenVal: $("clipLenVal"),
    clipCount: $("clipCount"), clipCountVal: $("clipCountVal"), clipCountHint: $("clipCountHint"),
    generate: $("generateBtn"), progressWrap: $("progressWrap"),
    progressFill: $("progressFill"), progressText: $("progressText"),
    results: $("resultsSection"), grid: $("clipsGrid"), resultsTitle: $("resultsTitle")
  };

  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(t._timer); t._timer = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function setProgress(pct, text) {
    els.progressWrap.hidden = false;
    els.progressFill.style.width = Math.round(pct) + "%";
    els.progressText.textContent = text;
  }
  function chipValue(rowId, attr) {
    const on = document.querySelector("#" + rowId + " .chip-on");
    return on ? on.dataset[attr] : null;
  }
  function wireChips(rowId, onPick) {
    $(rowId).addEventListener("click", e => {
      const btn = e.target.closest(".chip"); if (!btn) return;
      document.querySelectorAll("#" + rowId + " .chip").forEach(c => c.classList.remove("chip-on"));
      btn.classList.add("chip-on");
      if (onPick) onPick(btn);
    });
  }

  /* ----- upload / link tabs ----- */
  function showTab(link) {
    $("tabUpload").classList.toggle("tab-on", !link);
    $("tabLink").classList.toggle("tab-on", link);
    $("panelUpload").hidden = link;
    $("panelLink").hidden = !link;
  }
  $("tabUpload").addEventListener("click", () => showTab(false));
  $("tabLink").addEventListener("click", () => showTab(true));

  /* ----- upload ----- */
  els.drop.addEventListener("click", () => els.file.click());
  els.file.addEventListener("change", () => { if (els.file.files[0]) loadFile(els.file.files[0]); });
  ["dragover", "dragenter"].forEach(ev => els.drop.addEventListener(ev, e => { e.preventDefault(); els.drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach(ev => els.drop.addEventListener(ev, e => { e.preventDefault(); els.drop.classList.remove("drag"); }));
  els.drop.addEventListener("drop", e => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  const LINK_APIS = ["https://muhib-clips-api-us.onrender.com", "https://muhib-clips-api.onrender.com"];
  const COBALT_API = "https://muhib-clips-dl.onrender.com";
  const SOCIAL_HOSTS = ["youtube.com", "youtu.be", "instagram.com", "facebook.com", "fb.watch", "tiktok.com", "x.com", "twitter.com", "vimeo.com", "dailymotion.com"];
  function linkStatus(msg) { const el = $("linkStatus"); if (el) el.textContent = msg; }

  $("loadLinkBtn").addEventListener("click", async () => {
    const url = els.link.value.trim();
    if (!url) return toast("Paste a video link first");
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return toast("That link does not look right"); }
    const isSocial = SOCIAL_HOSTS.some(h => host === h || host.endsWith("." + h));
    const btn = $("loadLinkBtn");
    btn.disabled = true;
    try {
      if (!isSocial) {
        // Direct video file link (MP4 etc.)
        linkStatus("Downloading video from link…");
        const res = await fetch(url);
        if (!res.ok) throw new Error("bad");
        const blob = await res.blob();
        if (!blob.type.startsWith("video")) throw new Error("notvideo");
        loadFile(new File([blob], url.split("/").pop().split("?")[0] || "video.mp4", { type: blob.type }));
        linkStatus("Video ready below. Now choose clip settings.");
        return;
      }
      // Social media link: try our resolver servers (two regions), then a second engine.
      let loaded = false;
      for (const api of LINK_APIS) {
        if (loaded) break;
        try {
          linkStatus("Checking link… first time can take about a minute while the free server wakes up.");
          const infoRes = await fetch(api + "/info", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url })
          });
          const info = await infoRes.json().catch(() => ({}));
          if (!infoRes.ok || !info.ok) throw new Error(info.error || "This link could not be fetched.");
          if (info.tooLong) throw new Error("Video is longer than 2 hours. Use a shorter video or upload a part of it.");
          linkStatus("Found: " + info.title + " (" + fmtTime(info.duration) + "). Downloading video…");
          const dlRes = await fetch(api + "/download", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, quality: 720 })
          });
          if (!dlRes.ok) {
            const err = await dlRes.json().catch(() => ({}));
            throw new Error(err.error || "Download failed.");
          }
          const total = Number(dlRes.headers.get("Content-Length")) || 0;
          const reader = dlRes.body.getReader();
          const chunks = []; let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value); received += value.length;
            linkStatus("Downloading video… " + fmtSize(received) + (total ? " of " + fmtSize(total) + " (" + Math.round(received / total * 100) + "%)" : ""));
          }
          const blob = new Blob(chunks, { type: "video/mp4" });
          if (!blob.size) throw new Error("Downloaded file was empty.");
          const safeName = (info.title || "video").replace(/[^A-Za-z0-9 _.-]+/g, "").slice(0, 60).trim() || "video";
          loadFile(new File([blob], safeName + ".mp4", { type: "video/mp4" }));
          linkStatus("Video downloaded: " + info.title + ". Now choose clip settings below.");
          toast("Video ready from link");
          loaded = true;
        } catch (e) { /* try next engine */ }
      }
      if (!loaded) {
        linkStatus("Trying the second download engine…");
        const cRes = await fetch(COBALT_API + "/", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({ url, videoQuality: "720", filenameStyle: "basic" })
        });
        const c = await cRes.json().catch(() => ({}));
        const fileUrl = c.url || (c.picker && c.picker[0] && c.picker[0].url);
        if (!fileUrl) throw new Error("This link could not be fetched — platforms block free servers sometimes. Download the video in its app and upload the file here instead; that always works.");
        linkStatus("Downloading video…");
        const fRes = await fetch(fileUrl);
        if (!fRes.ok) throw new Error("Download failed. Upload the video file instead.");
        const blob = await fRes.blob();
        if (!blob.size) throw new Error("Downloaded file was empty. Upload the video file instead.");
        loadFile(new File([blob], "linked-video.mp4", { type: blob.type || "video/mp4" }));
        linkStatus("Video downloaded. Now choose clip settings below.");
        toast("Video ready from link");
      }
    } catch (e) {
      linkStatus(e.message || "That link could not be loaded.");
      toast(e.message || "Link failed — upload the video file instead");
    } finally {
      btn.disabled = false;
    }
  });

  function loadFile(file) {
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.file = file; state.name = file.name; state.size = file.size;
    state.objectUrl = URL.createObjectURL(file);
    state.transcript = null;
    els.video.src = state.objectUrl;
    els.info.hidden = false;
    $("infoName").textContent = file.name;
    $("infoSize").textContent = fmtSize(file.size);
    els.results.hidden = true; els.grid.innerHTML = ""; state.clips = [];
    els.video.onloadedmetadata = () => {
      state.duration = els.video.duration || 0;
      $("infoDuration").textContent = fmtTime(state.duration);
      $("infoRes").textContent = els.video.videoWidth + "×" + els.video.videoHeight;
      refreshPossible();
      els.generate.disabled = false;
      toast("Video ready: " + fmtTime(state.duration) + " long");
      $("stepSettings").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    els.video.onerror = () => toast("This video format cannot play in the browser. Try MP4.");
  }

  function refreshPossible() {
    const grid = $("possibleGrid"); grid.innerHTML = "";
    const currentLen = Number(els.clipLen.value);
    [15, 20, 30, 45, 60].forEach(len => {
      const cell = document.createElement("div");
      cell.className = "possible-cell" + (len === currentLen ? " on" : "");
      cell.innerHTML = "<b>" + possibleClips(state.duration, len) + "</b><span>" + len + "s clips</span>";
      cell.title = "Use " + len + " second clips";
      cell.addEventListener("click", () => setClipLen(len));
      grid.appendChild(cell);
    });
    $("possibleNote").textContent = state.duration
      ? "Your " + fmtTime(state.duration) + " video can make about " + possibleClips(state.duration, currentLen) +
        " clips of " + currentLen + " seconds. Tap a box to change clip length."
      : "";
    refreshCountLimits();
  }

  function refreshCountLimits() {
    const len = Number(els.clipLen.value);
    const maxFit = state.duration ? Math.max(1, possibleClips(state.duration, len)) : 20;
    const overlap = $("overlapToggle").checked;
    const max = Math.min(30, overlap ? maxFit * 2 : maxFit);
    els.clipCount.max = Math.max(1, max);
    if (Number(els.clipCount.value) > max) els.clipCount.value = max;
    if (state.duration && Number(els.clipCount.value) < 1) els.clipCount.value = 1;
    els.clipCountVal.textContent = els.clipCount.value + " clips";
    els.clipCountHint.textContent = state.duration
      ? "Maximum " + max + " clips of " + len + "s from this video" + (overlap ? " (overlap on)" : "") + "."
      : "Add a video first — the maximum updates from its duration.";
  }

  function setClipLen(len) {
    els.clipLen.value = len;
    els.clipLenVal.textContent = len + " sec";
    document.querySelectorAll("#presetRow .chip").forEach(c =>
      c.classList.toggle("chip-on", Number(c.dataset.preset) === len));
    refreshPossible();
  }

  wireChips("presetRow", btn => setClipLen(Number(btn.dataset.preset)));
  wireChips("modeRow");
  wireChips("captionRow", () => renderCaptionPreviews());
  els.clipLen.addEventListener("input", () => setClipLen(Number(els.clipLen.value)));
  els.clipCount.addEventListener("input", refreshCountLimits);
  $("overlapToggle").addEventListener("change", refreshCountLimits);
  $("formatSel").addEventListener("change", () => renderClips(false));
  $("helpBtn").addEventListener("click", () => { $("helpModal").hidden = false; });
  $("closeHelpBtn").addEventListener("click", () => { $("helpModal").hidden = true; });
  $("helpModal").addEventListener("click", e => { if (e.target.id === "helpModal") $("helpModal").hidden = true; });

  /* ----- optional AI caption key (stored only in this browser) ----- */
  const keyInput = $("aiKeyInput");
  if (localStorage.getItem("muhibClipsAiKey")) {
    keyInput.value = localStorage.getItem("muhibClipsAiKey");
    $("keyStatus").textContent = "Key saved in this browser. AI captions will run on Generate.";
  }
  $("saveKeyBtn").addEventListener("click", () => {
    const v = keyInput.value.trim();
    if (v) { localStorage.setItem("muhibClipsAiKey", v); $("keyStatus").textContent = "Key saved in this browser only."; toast("AI caption key saved"); }
    else { localStorage.removeItem("muhibClipsAiKey"); $("keyStatus").textContent = "Key removed."; }
  });

  /* ----- analysis ----- */
  async function analyzeAudio(file, duration) {
    const buf = await file.arrayBuffer();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    try {
      const audio = await ctx.decodeAudioData(buf);
      const ch = audio.getChannelData(0);
      const sr = audio.sampleRate;
      const secs = Math.max(1, Math.ceil(duration));
      const energy = new Array(secs).fill(0);
      const step = 16; // sample sparsely: fast on light phones
      for (let s = 0; s < secs; s++) {
        const from = Math.floor(s * sr), to = Math.min(ch.length, Math.floor((s + 1) * sr));
        let sum = 0, n = 0, pk = 0;
        for (let i = from; i < to; i += step) {
          const v = Math.abs(ch[i]); sum += v * v; n++; if (v > pk) pk = v;
        }
        energy[s] = n ? Math.sqrt(sum / n) * 0.75 + pk * 0.25 : 0;
      }
      const max = Math.max(...energy, 0.0001);
      return energy.map(v => Math.min(1, v / max));
    } finally { ctx.close(); }
  }

  async function analyzeScenes(duration, onProgress) {
    const secs = Math.max(1, Math.ceil(duration));
    const scene = new Array(secs).fill(0);
    const samples = Math.min(120, Math.max(10, Math.floor(duration)));
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = state.objectUrl;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; setTimeout(res, 4000); });
    const canvas = document.createElement("canvas"); canvas.width = 48; canvas.height = 27;
    const cx = canvas.getContext("2d", { willReadFrequently: true });
    let prev = null;
    for (let i = 0; i < samples; i++) {
      const t = (i / samples) * Math.max(0, duration - 0.2);
      await seekTo(v, t);
      try {
        cx.drawImage(v, 0, 0, 48, 27);
        const data = cx.getImageData(0, 0, 48, 27).data;
        const gray = new Float32Array(48 * 27);
        for (let p = 0, j = 0; p < data.length; p += 4, j++) gray[j] = (data[p] + data[p + 1] + data[p + 2]) / 3;
        if (prev) {
          let diff = 0; for (let j = 0; j < gray.length; j++) diff += Math.abs(gray[j] - prev[j]);
          const score = Math.min(1, (diff / gray.length) / 42);
          const sec = Math.min(secs - 1, Math.floor(t));
          if (score > scene[sec]) scene[sec] = score;
        }
        prev = gray;
      } catch (e) { /* frame not readable; skip */ }
      if (onProgress && i % 8 === 0) onProgress(i / samples);
    }
    v.removeAttribute("src"); v.load();
    return scene;
  }

  function seekTo(video, t) {
    return new Promise(res => {
      let done = false;
      const finish = () => { if (!done) { done = true; video.removeEventListener("seeked", finish); res(); } };
      video.addEventListener("seeked", finish);
      try { video.currentTime = t; } catch (e) { finish(); }
      setTimeout(finish, 900);
    });
  }

  async function transcribeWithKey(file) {
    const key = localStorage.getItem("muhibClipsAiKey");
    if (!key) return null;
    if (file.size > 25 * 1024 * 1024) { toast("AI captions skipped: video over 25 MB"); return null; }
    const form = new FormData();
    form.append("file", file);
    form.append("model", "whisper-large-v3-turbo");
    form.append("response_format", "verbose_json");
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: "Bearer " + key }, body: form
    });
    if (!res.ok) throw new Error("caption service " + res.status);
    const json = await res.json();
    return (json.segments || []).map(s => ({ start: s.start, end: s.end, text: (s.text || "").trim() }));
  }

  els.generate.addEventListener("click", async () => {
    if (!state.file || !state.duration) return toast("Add a video first");
    els.generate.disabled = true;
    try {
      const clipLen = Number(els.clipLen.value);
      const count = Number(els.clipCount.value);
      const mode = chipValue("modeRow", "mode") || "smart";
      let energy = null, scene = null, speech = null;

      if (mode !== "even") {
        setProgress(8, "Listening to the audio — finding strong moments…");
        try { energy = await analyzeAudio(state.file, state.duration); }
        catch (e) { energy = null; }
        setProgress(38, "Watching scene changes…");
        try { scene = await analyzeScenes(state.duration, p => setProgress(38 + p * 34, "Watching scene changes…")); }
        catch (e) { scene = null; }
      }
      if (localStorage.getItem("muhibClipsAiKey")) {
        setProgress(76, "Making AI captions from speech…");
        try {
          state.transcript = await transcribeWithKey(state.file);
          if (state.transcript) {
            speech = new Array(Math.ceil(state.duration)).fill(0);
            state.transcript.forEach(seg => {
              const words = seg.text.split(/\s+/).length;
              for (let s = Math.floor(seg.start); s < Math.min(speech.length, Math.ceil(seg.end)); s++)
                speech[s] = Math.min(1, speech[s] + words / 14);
            });
          }
        } catch (e) { toast("AI captions failed — clips still generated"); state.transcript = null; }
      }
      setProgress(88, "Scoring clips and picking the best " + count + "…");
      let segments = pickSegments({
        duration: state.duration, clipLen, count, mode, energy, scene, speech,
        overlap: $("overlapToggle").checked
      });
      const category = $("categorySel").value;
      if ($("sortToggle").checked) segments.sort((a, b) => b.score - a.score);
      else segments.sort((a, b) => a.start - b.start);

      state.clips = segments.map((seg, i) => ({
        start: seg.start, end: seg.end, score: seg.score,
        title: hookTitle(category, i),
        caption: captionFor(seg)
      }));
      setProgress(100, "Done — " + state.clips.length + " clips ready below.");
      renderClips(true);
      toast(state.clips.length + (state.clips.length === 1 ? " clip ready" : " clips ready"));
      els.results.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      setProgress(0, "Something went wrong. Try a smaller MP4 video.");
      toast("Generate failed — try another video");
    } finally {
      els.generate.disabled = false;
    }
  });

  function captionFor(seg) {
    if (state.transcript && state.transcript.length) {
      const words = state.transcript
        .filter(s => s.end > seg.start && s.start < seg.end)
        .map(s => s.text).join(" ").trim();
      if (words) return words.slice(0, 140);
    }
    return "";
  }

  /* ----- results ----- */
  function renderClips(scroll) {
    if (!state.clips.length) { els.results.hidden = true; return; }
    els.results.hidden = false;
    els.resultsTitle.textContent = "Your " + state.clips.length + " clips";
    const format = $("formatSel").value;
    const fmtClass = "fmt-" + format.replace(":", "-");
    const capStyle = chipValue("captionRow", "caption") || "bold";
    els.grid.innerHTML = "";
    state.clips.forEach((clip, i) => {
      const card = document.createElement("article");
      card.className = "clip-card";
      card.innerHTML =
        '<div class="clip-media ' + fmtClass + '">' +
          '<video playsinline preload="metadata" src="' + state.objectUrl + '#t=' + (clip.start + 0.3) + '"></video>' +
          '<span class="score-badge">Score <b>' + clip.score + '</b></span>' +
          '<span class="time-badge">' + fmtTime(clip.start) + " – " + fmtTime(clip.end) + "</span>" +
          (capStyle !== "off" ? '<div class="caption-preview cap-' + capStyle + '">' + escapeHtml(clip.caption || clip.title) + "</div>" : "") +
        "</div>" +
        '<div class="clip-body">' +
          '<input type="text" class="clip-title" value="' + escapeAttr(clip.title) + '" aria-label="Hook title">' +
          '<input type="text" class="clip-caption" placeholder="Caption text on video (optional)" value="' + escapeAttr(clip.caption) + '" aria-label="Caption">' +
          '<div class="trim-row">' +
            '<label>Start ' + fmtTime(clip.start) + '<input type="range" class="trim-start" min="0" max="' + Math.max(0, state.duration - 3) + '" step="0.5" value="' + clip.start + '"></label>' +
            '<label>End ' + fmtTime(clip.end) + '<input type="range" class="trim-end" min="3" max="' + state.duration + '" step="0.5" value="' + clip.end + '"></label>' +
          "</div>" +
          '<div class="export-progress"><div></div></div>' +
          '<div class="clip-actions">' +
            '<button class="btn btn-download">Download clip</button>' +
            '<button class="btn btn-ghost btn-copy">Copy title</button>' +
          "</div>" +
        "</div>";
      const video = card.querySelector("video");
      video.addEventListener("play", () => {
        if (video.currentTime < clip.start || video.currentTime >= clip.end) video.currentTime = clip.start;
      });
      video.addEventListener("timeupdate", () => {
        if (video.currentTime >= clip.end) { video.pause(); video.currentTime = clip.start; }
      });
      video.addEventListener("click", () => { video.paused ? video.play() : video.pause(); });
      card.querySelector(".clip-title").addEventListener("input", e => { clip.title = e.target.value; renderCaptionPreviews(); });
      card.querySelector(".clip-caption").addEventListener("input", e => { clip.caption = e.target.value; renderCaptionPreviews(); });
      card.querySelector(".trim-start").addEventListener("input", e => {
        clip.start = Math.min(Number(e.target.value), clip.end - 3);
        e.target.parentElement.firstChild.textContent = "Start " + fmtTime(clip.start);
        video.currentTime = clip.start;
        card.querySelector(".time-badge").textContent = fmtTime(clip.start) + " – " + fmtTime(clip.end);
      });
      card.querySelector(".trim-end").addEventListener("input", e => {
        clip.end = Math.max(Number(e.target.value), clip.start + 3);
        e.target.parentElement.firstChild.textContent = "End " + fmtTime(clip.end);
        card.querySelector(".time-badge").textContent = fmtTime(clip.start) + " – " + fmtTime(clip.end);
      });
      card.querySelector(".btn-copy").addEventListener("click", async () => {
        const text = clip.title + "\n" + (TAGS[$("categorySel").value] || TAGS.general);
        try {
          if (window.MuhibNative && window.MuhibNative.copyText) window.MuhibNative.copyText(text);
          else await navigator.clipboard.writeText(text);
          toast("Title + hashtags copied");
        } catch (e) { toast(text); }
      });
      card.querySelector(".btn-download").addEventListener("click", async e => {
        await exportClip(clip, i, card, e.currentTarget);
      });
      els.grid.appendChild(card);
    });
    if (scroll) els.results.scrollIntoView({ behavior: "smooth" });
  }

  function renderCaptionPreviews() {
    const capStyle = chipValue("captionRow", "caption") || "bold";
    document.querySelectorAll(".clip-card").forEach((card, i) => {
      const clip = state.clips[i]; if (!clip) return;
      let el = card.querySelector(".caption-preview");
      if (capStyle === "off") { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement("div");
        card.querySelector(".clip-media").appendChild(el);
      }
      el.className = "caption-preview cap-" + capStyle;
      el.textContent = clip.caption || clip.title;
    });
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function escapeAttr(s) { return escapeHtml(s); }

  /* ----- export (record canvas + audio in real time) ----- */
  function exportSize() {
    const format = $("formatSel").value;
    const q = Number($("qualitySel").value);
    if (format === "9:16") return [Math.round(q * 9 / 16 / 2) * 2, q];
    if (format === "4:5") return [Math.round(q * 4 / 5 / 2) * 2, q];
    if (format === "1:1") return [q, q];
    return [q, Math.round(q * 9 / 16 / 2) * 2];
  }

  async function exportClip(clip, index, card, btn) {
    if (state.exporting) return toast("One clip is already exporting");
    state.exporting = true; state.cancelExport = false;
    const bar = card ? card.querySelector(".export-progress") : null;
    const fill = bar ? bar.querySelector("div") : null;
    if (bar) bar.style.display = "block";
    if (btn) { btn.disabled = true; btn.textContent = "Exporting… tap again to cancel"; btn.onclick = () => { state.cancelExport = true; }; }
    try {
      const blob = await recordClip(clip, p => { if (fill) fill.style.width = Math.round(p * 100) + "%"; });
      if (blob && !state.cancelExport) {
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        const filename = "muhib-clip-" + (index + 1) + "-" + clip.score + "." + ext;
        await saveBlob(blob, filename);
        toast("Clip " + (index + 1) + " downloaded (" + ext.toUpperCase() + ")");
      } else if (state.cancelExport) toast("Export cancelled");
    } catch (e) {
      toast("Export failed on this browser. Try Fast 540p quality.");
    } finally {
      state.exporting = false;
      if (bar) bar.style.display = "none";
      if (fill) fill.style.width = "0%";
      if (btn) { btn.disabled = false; btn.textContent = "Download clip"; btn.onclick = null; }
    }
  }

  /* Save an exported clip. Inside the Muhib Clips app the native bridge
     writes it to the phone Downloads folder (a WebView cannot download
     blob: links by itself); in a normal browser a normal download runs. */
  async function saveBlob(blob, filename) {
    if (window.MuhibNative && window.MuhibNative.saveChunk) {
      const CHUNK = 384 * 1024;
      const total = Math.max(1, Math.ceil(blob.size / CHUNK));
      for (let i = 0; i < total; i++) {
        const slice = blob.slice(i * CHUNK, (i + 1) * CHUNK);
        const b64 = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result).split(",")[1] || "");
          r.onerror = rej;
          r.readAsDataURL(slice);
        });
        window.MuhibNative.saveChunk(filename, i, total, b64);
      }
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function recordClip(clip, onProgress) {
    return new Promise(async (resolve, reject) => {
      const [W, H] = exportSize();
      const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
      const cx = canvas.getContext("2d");
      const v = document.createElement("video");
      v.src = state.objectUrl; v.playsInline = true; v.preload = "auto";
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const actx = new Ctx();
      let recorder = null;
      try {
        await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; setTimeout(res, 5000); });
        await seekTo(v, clip.start);
        const source = actx.createMediaElementSource(v);
        const dest = actx.createMediaStreamDestination();
        source.connect(dest); source.connect(actx.destination);
        await actx.resume();
        const stream = canvas.captureStream(30);
        dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
        const mime = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"]
          .find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
        recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6000000 } : { videoBitsPerSecond: 6000000 });
        const chunks = [];
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        recorder.onstop = () => { actx.close(); resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" })); };
        recorder.onerror = reject;

        const frameStyle = $("frameSel").value;
        const capStyle = chipValue("captionRow", "caption") || "bold";
        const captionText = (clip.caption || clip.title || "").trim();
        const words = captionText.split(/\s+/).filter(Boolean);
        const duration = clip.end - clip.start;

        function draw() {
          cx.fillStyle = "#000"; cx.fillRect(0, 0, W, H);
          const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
          if (frameStyle === "blur") {
            drawCover(cx, v, W, H, vw, vh, true);
            cx.save(); cx.filter = "blur(28px) brightness(.65)";
            drawCover(cx, v, W, H, vw, vh, true); cx.restore();
            drawContain(cx, v, W, H, vw, vh);
          } else if (frameStyle === "fit") {
            drawContain(cx, v, W, H, vw, vh);
          } else {
            drawCover(cx, v, W, H, vw, vh, false);
          }
          if (capStyle !== "off" && words.length) drawCaption(cx, W, H, words, (v.currentTime - clip.start) / duration, capStyle);
          if ($("watermarkToggle").checked) {
            cx.font = "700 " + Math.round(W * 0.035) + "px system-ui, sans-serif";
            cx.textAlign = "right"; cx.fillStyle = "rgba(255,255,255,.85)";
            cx.shadowColor = "rgba(0,0,0,.8)"; cx.shadowBlur = 6;
            cx.fillText("Muhib Clips", W - 18, 40);
            cx.shadowBlur = 0;
          }
        }
        draw();
        await v.play();
        recorder.start(250);
        const startedAt = Date.now();
        const tick = () => {
          draw();
          onProgress(Math.min(1, (v.currentTime - clip.start) / duration));
          if (state.cancelExport || v.currentTime >= clip.end || v.ended || Date.now() - startedAt > duration * 1000 + 400) {
            v.pause();
            if (recorder.state !== "inactive") recorder.stop();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setTimeout(() => { if (recorder && recorder.state !== "inactive") { v.pause(); recorder.stop(); } }, duration * 1000 + 2500);
      } catch (e) {
        try { actx.close(); } catch (_) {}
        reject(e);
      }
    });
  }

  function drawCover(cx, v, W, H, vw, vh) {
    const scale = Math.max(W / vw, H / vh);
    const w = vw * scale, h = vh * scale;
    cx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
  }
  function drawContain(cx, v, W, H, vw, vh) {
    const scale = Math.min(W / vw, H / vh);
    const w = vw * scale, h = vh * scale;
    cx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
  }
  function drawCaption(cx, W, H, words, progress, style) {
    const perChunk = 4;
    const chunks = [];
    for (let i = 0; i < words.length; i += perChunk) chunks.push(words.slice(i, i + perChunk));
    const idx = Math.min(chunks.length - 1, Math.floor(progress * chunks.length));
    const chunk = chunks[idx];
    const local = progress * chunks.length - idx;
    const active = Math.min(chunk.length - 1, Math.floor(local * chunk.length));
    const fontSize = Math.round(W * 0.085);
    cx.font = "900 " + fontSize + "px system-ui, sans-serif";
    cx.textAlign = "left"; cx.textBaseline = "middle";
    const gap = fontSize * 0.28;
    const widths = chunk.map(w => cx.measureText(w.toUpperCase()).width);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (chunk.length - 1);
    let x = (W - total) / 2;
    const y = H * 0.82;
    chunk.forEach((w, i) => {
      const isActive = i === active;
      cx.lineWidth = Math.max(4, fontSize * 0.16);
      cx.strokeStyle = "#000"; cx.lineJoin = "round";
      const text = w.toUpperCase();
      cx.strokeText(text, x, y);
      cx.fillStyle = isActive ? "#f472b6" : (style === "bold" ? "#fde047" : style === "neon" ? "#4ade80" : "#ffffff");
      cx.fillText(text, x, y);
      x += widths[i] + gap;
    });
  }

  $("downloadAllBtn").addEventListener("click", async () => {
    if (!state.clips.length) return;
    toast("Downloading " + state.clips.length + " clips one by one — keep tab open");
    const cards = document.querySelectorAll(".clip-card");
    for (let i = 0; i < state.clips.length; i++) {
      if (state.cancelExport) break;
      await exportClip(state.clips[i], i, cards[i], cards[i] ? cards[i].querySelector(".btn-download") : null);
      await new Promise(r => setTimeout(r, 600));
    }
    toast("All clips done");
  });

  refreshCountLimits();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}
