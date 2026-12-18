// ============================================================
//  MERA AI AGENT v1.0 — Sab-in-One Personal AI Dashboard
//  ------------------------------------------------------------
//  Features : AI Chat (memory) • GitHub Bot (README / Repo
//             Report / AutoCommit / Issues) • Instagram +
//             YouTube (captions / ideas / schedule / analytics)
//             • Reminders • Multi-language
//  Hosting  : Cloudflare Workers (FREE plan)
//  AI Brain : Workers AI — Llama 3.3 70B   (binding naam: AI)
//  Storage  : Cloudflare KV                (binding naam: KV)
//  Secrets  : GITHUB_TOKEN, YOUTUBE_API_KEY, IG_TOKEN, IG_USER_ID
//  Setup    : Step-by-step guide = AI-Agent-Setup-Guide.pdf
//  ============================================================
//  Ye POORA file ek hi hai: dashboard (HTML) + server (API).
//  Deploy karna bilkul easy hai — bas Cloudflare ke code editor
//  me is file ka saara content paste karke "Deploy" dabao.
// ============================================================
'use strict';

const AI_MODEL = '@cf/meta-llama/llama-3.3-70b-instruct-fp8-fast';
const MAX_MEMORY = 24; // kitne purane chat messages yaad rehte hain

/* ---------------- tiny helpers ---------------- */
function json(obj, status) {
  return new Response(JSON.stringify(obj, null, 2), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}
async function readBody(request) {
  try { return await request.json(); } catch (e) { return {}; }
}
function str(v, max) {
  const s = String(v == null ? '' : v).trim();
  return max ? s.slice(0, max) : s;
}
function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function parseJsonLoose(text) {
  const t = String(text == null ? '' : text);
  try { return JSON.parse(t); } catch (e) {}
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e2) {} }
  try { return JSON.parse(t.replace(/```(json)?/gi, '').trim()); } catch (e3) {}
  return null;
}
function sortItems(list, field) {
  return list.slice().sort(function (a, b) {
    const ad = a.done ? 1 : 0, bd = b.done ? 1 : 0;
    if (ad !== bd) return ad - bd;
    return String(a[field]).localeCompare(String(b[field]));
  });
}

/* ---------------- AI brain ---------------- */
async function aiRun(env, messages, maxTokens) {
  if (!env.AI) {
    throw new Error('Workers AI binding nahi mila. Fix: Worker > Settings > Bindings > Add binding > Workers AI > binding naam "AI" rakho (Guide Step 4).');
  }
  const res = await env.AI.run(AI_MODEL, { messages: messages, max_tokens: maxTokens || 1800 });
  const raw = typeof res === 'string' ? res : ((res && (res.response || res.result)) || '');
  const text = String(raw).trim();
  if (!text) throw new Error('AI ne khali jawab bheja — 10 second baad retry karo (ya free quota check karo).');
  return text;
}
function langLine(language) {
  if (language && language !== 'Auto' && language !== 'auto') {
    return ' ALWAYS write your response in this language: ' + language + '.';
  }
  return ' Default style: friendly Hinglish (Hindi in Roman script mixed with English) jab user Hindi/Hinglish me likhe, warna user ki language follow karo.';
}

/* ---------------- GitHub API ---------------- */
async function gh(env, path, options) {
  if (!env.GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN secret missing. Fix: Worker > Settings > Variables and Secrets > Add > Secret > naam "GITHUB_TOKEN" (Guide Step 6).');
  }
  const opts = options || {};
  const headers = Object.assign({
    'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'mera-ai-agent',
    'Content-Type': 'application/json'
  }, opts.headers || {});
  const res = await fetch('https://api.github.com' + path, Object.assign({}, opts, { headers: headers }));
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) {
    let hint = '';
    if (res.status === 401) hint = ' (token invalid/expired — naya token banao)';
    else if (res.status === 403) hint = ' (token permissions kam hain — Contents + Issues Read/Write do)';
    else if (res.status === 404) hint = ' (repo nahi mila, ya private hai aur token ko access nahi diya)';
    throw new Error('GitHub API ' + res.status + ': ' + ((data && data.message) || 'error') + hint);
  }
  return data;
}
function parseRepo(name) {
  const p = str(name)
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = p.split('/');
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    throw new Error('Repo ka format: owner/repo — jaise "zaid/meri-app" (ya pura GitHub link paste karo).');
  }
  return { owner: parts[0], repo: parts[1] };
}

/* ================= MAIN ROUTER ================= */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/' && request.method === 'GET') {
      return new Response(HTML_PAGE, {
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    if (url.pathname.indexOf('/api/') === 0) {
      try {
        return await handleApi(url.pathname, request, env);
      } catch (err) {
        return json({ error: (err && err.message) || 'Server error' }, 500);
      }
    }
    return json({ error: 'Not found — dashboard "/" par kholo.' }, 404);
  },
  async scheduled(controller, env, ctx) {
    // Optional cron trigger (Settings > Triggers > Add Cron):
    // due reminders ko "notified" mark kar deta hai
    try { await apiReminder(env, { action: 'check' }); } catch (e) {}
  }
};

async function handleApi(path, request, env) {
  const b = request.method === 'POST' ? await readBody(request) : {};
  switch (path) {
    case '/api/status':            return apiStatus(env);
    case '/api/chat':              return apiChat(env, b);
    case '/api/memory':            return apiMemory(env, b);
    case '/api/github/readme':     return apiGhReadme(env, b);
    case '/api/github/commit':     return apiGhCommit(env, b);
    case '/api/github/report':     return apiGhReport(env, b);
    case '/api/github/issues':     return apiGhIssues(env, b);
    case '/api/social/captions':   return apiCaptions(env, b);
    case '/api/social/ideas':      return apiIdeas(env, b);
    case '/api/social/schedule':   return apiSchedule(env, b);
    case '/api/social/analytics':  return apiAnalytics(env, b);
    case '/api/reminder':          return apiReminder(env, b);
    default: return json({ error: 'Unknown API: ' + path }, 404);
  }
}

/* ================= STATUS ================= */
function apiStatus(env) {
  return json({
    model: AI_MODEL,
    ai: !!env.AI,
    kv: !!env.KV,
    github: !!env.GITHUB_TOKEN,
    youtube: !!env.YOUTUBE_API_KEY,
    instagram: !!(env.IG_TOKEN && env.IG_USER_ID)
  });
}

/* ================= CHAT (memory ke saath) ================= */
async function apiChat(env, b) {
  const msg = str(b.message, 4000);
  if (!msg) return json({ error: 'Message khali hai — kuch likho!' });
  const sessionId = str(b.sessionId, 64) || 'default';
  const language = str(b.language, 40) || 'Auto';

  let history = [];
  if (env.KV) {
    const raw = await env.KV.get('chat_' + sessionId);
    if (raw) { try { history = JSON.parse(raw) || []; } catch (e) { history = []; } }
  }

  const system =
    'You are "Mera AI Agent" — ek smart, helpful personal AI assistant jo Cloudflare Workers par hosted hai ' +
    'aur GitHub + Instagram + YouTube automation tools ke saath aata hai. ' +
    'Specialties: content likhna (captions, scripts, bios, emails), coding help, planning, aur everyday sawal-jawab. ' +
    'Jawab clear, friendly, practical rakho; markdown (bold, lists, code blocks) use karo. ' +
    'Current date: ' + new Date().toISOString().slice(0, 10) + '.' + langLine(language);

  const messages = [{ role: 'system', content: system }].concat(history, [{ role: 'user', content: msg }]);
  const reply = await aiRun(env, messages, 2000);

  history = history.concat([{ role: 'user', content: msg }, { role: 'assistant', content: reply }]);
  while (history.length > MAX_MEMORY) history.shift();
  if (env.KV) {
    await env.KV.put('chat_' + sessionId, JSON.stringify(history), { expirationTtl: 60 * 60 * 24 * 30 });
  }
  return json({ reply: reply });
}

async function apiMemory(env, b) {
  const sessionId = str(b.sessionId, 64) || 'default';
  if (env.KV) await env.KV.delete('chat_' + sessionId);
  return json({ ok: true });
}

/* ================= GITHUB: README BOT ================= */
async function apiGhReadme(env, b) {
  const r = parseRepo(b.repo);
  const base = '/repos/' + r.owner + '/' + r.repo;
  const meta = await gh(env, base);
  const langs = await gh(env, base + '/languages').catch(function () { return {}; });
  const existing = await gh(env, base + '/contents/README.md').catch(function () { return null; });

  const langList = Object.keys(langs).join(', ') || meta.language || 'Not detected';
  const topics = (meta.topics || []).join(', ');
  const prompt =
    'Write a professional, modern README.md for this GitHub repository:\n' +
    'Name: ' + meta.name + '\n' +
    'Description: ' + (meta.description || 'none') + '\n' +
    'Languages: ' + langList + '\n' +
    'Topics: ' + (topics || 'none') + '\n' +
    'Stars: ' + meta.stargazers_count + ' | Forks: ' + meta.forks_count + '\n' +
    'License: ' + (meta.license ? meta.license.spdx_id : 'none') + '\n\n' +
    'Requirements: H1 title + one-line tagline, 3-4 shields.io badges, About section, Features list, ' +
    'Tech stack table, Installation with realistic commands, Usage example code block, Project structure tree, ' +
    'Contributing + License footer.\n' +
    'Output ONLY raw markdown (first line must be the # title). No explanations, no ``` fences.';

  const markdown = await aiRun(env, [{ role: 'user', content: prompt }], 2500);
  return json({ name: meta.full_name, exists: !!existing, markdown: markdown });
}

/* ================= GITHUB: FILE COMMIT (AutoCommit + README save) ================= */
async function apiGhCommit(env, b) {
  const r = parseRepo(b.repo);
  const filePath = str(b.path).replace(/^\/+/, '');
  if (!filePath) return json({ error: 'File path chahiye — jaise README.md ya docs/notes.md' });
  const content = String(b.content == null ? '' : b.content);
  if (!content.trim()) return json({ error: 'File ka content khali hai' });
  const commitMsg = str(b.message) || ('Update ' + filePath + ' — via Mera AI Agent');
  const branch = str(b.branch);

  let sha = null;
  const existing = await gh(env, '/repos/' + r.owner + '/' + r.repo + '/contents/' + encodeURI(filePath))
    .catch(function () { return null; });
  if (existing && existing.sha) sha = existing.sha;

  const payload = { message: commitMsg, content: b64encode(content) };
  if (sha) payload.sha = sha;
  if (branch) payload.branch = branch;

  const res = await gh(env, '/repos/' + r.owner + '/' + r.repo + '/contents/' + encodeURI(filePath), {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
  return json({
    ok: true,
    updated: !!sha,
    url: (res.commit && res.commit.html_url) || ('https://github.com/' + r.owner + '/' + r.repo)
  });
}

/* ================= GITHUB: REPO REPORT ================= */
async function apiGhReport(env, b) {
  const r = parseRepo(b.repo);
  const base = '/repos/' + r.owner + '/' + r.repo;
  const meta = await gh(env, base);
  const langs = await gh(env, base + '/languages').catch(function () { return {}; });
  const commits = await gh(env, base + '/commits?per_page=6').catch(function () { return []; });
  const issues = await gh(env, base + '/issues?state=open&per_page=10').catch(function () { return []; });
  const realIssues = issues.filter(function (i) { return !i.pull_request; });

  const stats = {
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    openIssues: meta.open_issues_count,
    language: meta.language || 'Mixed',
    allLangs: Object.keys(langs),
    license: meta.license ? meta.license.spdx_id : 'None',
    createdAt: String(meta.created_at || '').slice(0, 10),
    pushedAt: String(meta.pushed_at || '').slice(0, 10),
    url: meta.html_url,
    desc: meta.description || ''
  };
  const commitLines = (Array.isArray(commits) ? commits : []).map(function (c) {
    const cm = c.commit || {};
    return '- ' + String((cm.author || {}).date || '').slice(0, 10) + ' — ' + String(cm.message || '').split('\n')[0].slice(0, 90);
  }).join('\n') || '- (commits nahi mile)';
  const issueLines = realIssues.slice(0, 10).map(function (i) {
    return '- #' + i.number + ' ' + i.title;
  }).join('\n') || '- (koi open issue nahi)';

  const prompt =
    'GitHub repo ka short health report likho — friendly expert tone, Hinglish, markdown, max 280 words. ' +
    'Sections: **Verdict** (2 line), **Project kya hai**, **Activity** (commits dekh kar), ' +
    '**Quality signals** (license, languages, issues), **Next 3 steps** (numbered, prioritized).\n\n' +
    'Repo: ' + meta.full_name + '\n' +
    'Desc: ' + (meta.description || '-') + '\n' +
    'Languages: ' + (Object.keys(langs).join(', ') || '-') + '\n' +
    'Stars: ' + stats.stars + ' | Forks: ' + stats.forks + ' | Open issues: ' + stats.openIssues +
    ' | License: ' + stats.license + '\n' +
    'Created: ' + stats.createdAt + ' | Last push: ' + stats.pushedAt + '\n' +
    'Recent commits:\n' + commitLines + '\n\nOpen issues:\n' + issueLines;
  const summary = await aiRun(env, [{ role: 'user', content: prompt }], 1300);

  return json({
    stats: stats,
    commits: (Array.isArray(commits) ? commits : []).map(function (c) {
      const cm = c.commit || {};
      return {
        date: String((cm.author || {}).date || '').slice(0, 10),
        msg: String(cm.message || '').split('\n')[0].slice(0, 100),
        author: (cm.author || {}).name || '?'
      };
    }),
    issues: realIssues.map(function (i) {
      return { number: i.number, title: i.title, url: i.html_url };
    }),
    summary: summary
  });
}

/* ================= GITHUB: ISSUES ================= */
async function apiGhIssues(env, b) {
  const r = parseRepo(b.repo);
  const base = '/repos/' + r.owner + '/' + r.repo + '/issues';

  if (b.action === 'create') {
    const title = str(b.title, 200);
    if (!title) return json({ error: 'Issue ka title likho' });
    const issue = await gh(env, base, { method: 'POST', body: JSON.stringify({ title: title, body: str(b.body, 6000) }) });
    return json({ ok: true, number: issue.number, url: issue.html_url });
  }

  if (b.action === 'ai-create') {
    const title = str(b.title, 200);
    if (!title) return json({ error: 'Issue ka title likho' });
    const desc = str(b.desc, 1000);
    const bodyMd = await aiRun(env, [{ role: 'user', content:
      'Write a professional GitHub issue BODY (markdown only, no fences) for this issue.\n' +
      'Title: "' + title + '"\nExtra context: ' + (desc || 'none') + '\n' +
      'Sections: **Type** (bug/feature), **What happened**, **Steps to reproduce** (agar bug hai), ' +
      '**Expected behaviour**, **Actual behaviour**, **Environment**, **Possible fix**. English me likho.'
    }], 900);
    const issue = await gh(env, base, { method: 'POST', body: JSON.stringify({ title: title, body: bodyMd }) });
    return json({ ok: true, number: issue.number, url: issue.html_url, body: bodyMd });
  }

  // default: list + AI triage
  const issues = await gh(env, base + '?state=open&per_page=15&sort=updated').catch(function () { return []; });
  const real = issues.filter(function (i) { return !i.pull_request; });
  let triage = '';
  if (real.length) {
    const list = real.map(function (i) {
      const labels = (i.labels || []).map(function (l) { return l.name; }).join(',');
      return '- #' + i.number + ' [' + labels + '] ' + i.title;
    }).join('\n');
    triage = await aiRun(env, [{ role: 'user', content:
      'Ye ek GitHub repo ke open issues hain:\n' + list + '\n\n' +
      'Har issue ke liye 1 line batao (Hinglish): issue kya hai + priority (HIGH/MED/LOW). ' +
      'End me "Pehle ye karo" recommendation do. Markdown list format.'
    }], 1100);
  } else {
    triage = 'Koi open issue nahi — repo bilkul clean hai!';
  }
  return json({
    issues: real.map(function (i) {
      return { number: i.number, title: i.title, url: i.html_url, labels: (i.labels || []).map(function (l) { return l.name; }) };
    }),
    triage: triage
  });
}

/* ================= SOCIAL: CAPTIONS ================= */
async function apiCaptions(env, b) {
  const platform = str(b.platform, 20) || 'Instagram';
  const topic = str(b.topic, 500);
  const tone = str(b.tone, 20) || 'Fun';
  const language = str(b.language, 40) || 'Hinglish';
  if (!topic) return json({ error: 'Topic likho — post kis baare me hai?' });

  const prompt =
    'You are a viral social media content expert. Platform: ' + platform + '. Tone: ' + tone + '. ' +
    'Captions language: ' + language + '.\n' +
    'Topic: ' + topic + '\n\n' +
    'Generate 3 scroll-stopping ' + platform + ' captions + 15 hashtags (mix of big and niche tags). ' +
    'Output ONLY valid JSON, no markdown fences, exactly this shape:\n' +
    '{"captions":[{"text":"caption 1 (1-3 lines, emojis where natural)","style":"why it works (1 line)"},' +
    '{"text":"caption 2","style":"..."},{"text":"caption 3","style":"..."}],"hashtags":["#tag1","#tag2"]}';
  const out = await aiRun(env, [{ role: 'user', content: prompt }], 1500);
  const parsed = parseJsonLoose(out);
  if (!parsed || !parsed.captions || !parsed.captions.length) return json({ raw: out });
  return json({
    captions: parsed.captions.slice(0, 3),
    hashtags: (parsed.hashtags || []).slice(0, 15)
  });
}

/* ================= SOCIAL: IDEAS ================= */
async function apiIdeas(env, b) {
  const platform = str(b.platform, 20) || 'Instagram';
  const niche = str(b.niche, 300);
  const language = str(b.language, 40) || 'Hinglish';
  if (!niche) return json({ error: 'Niche/topic likho — jaise "fitness", "tech reviews", "cooking"' });

  const prompt =
    'You are a top content strategist. Platform: ' + platform + '. Niche: ' + niche + '. Ideas language: ' + language + '.\n' +
    'Next 2 weeks ke liye 5 content ideas do. Har idea: catchy hook/title, best format ' +
    '(Reel/Carousel/Short/Long video/Post), kya dikhana hai (2 lines), kyu chalega (1 line), best posting time.\n' +
    'Output ONLY valid JSON, no fences:\n' +
    '{"ideas":[{"title":"","format":"","detail":"","why":"","time":""}]} — exactly 5 items.';
  const out = await aiRun(env, [{ role: 'user', content: prompt }], 1600);
  const parsed = parseJsonLoose(out);
  if (!parsed || !parsed.ideas || !parsed.ideas.length) return json({ raw: out });
  return json({ ideas: parsed.ideas.slice(0, 5) });
}

/* ================= SOCIAL: SCHEDULE (content calendar) ================= */
async function apiSchedule(env, b) {
  if (!env.KV) {
    throw new Error('KV binding nahi mila. Fix: Worker > Settings > Bindings > Add > KV namespace > naam "KV" (Guide Step 5).');
  }
  const key = 'social_schedule';
  let list = [];
  const raw = await env.KV.get(key);
  if (raw) { try { list = JSON.parse(raw) || []; } catch (e) { list = []; } }

  if (b.action === 'add') {
    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      platform: str(b.platform, 20) || 'Instagram',
      datetime: str(b.datetime, 20),
      caption: str(b.caption, 2000),
      notes: str(b.notes, 300),
      done: false,
      created: new Date().toISOString()
    };
    if (!item.datetime) return json({ error: 'Date + time chuno' });
    if (!item.caption) return json({ error: 'Caption likho (ya Captions tool se banao)' });
    list.push(item);
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'datetime') });
  }
  if (b.action === 'delete') {
    list = list.filter(function (x) { return x.id !== b.id; });
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'datetime') });
  }
  if (b.action === 'done') {
    list = list.map(function (x) { if (x.id === b.id) { x.done = true; } return x; });
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'datetime') });
  }
  return json({ list: sortItems(list, 'datetime') });
}

/* ================= SOCIAL: ANALYTICS (YouTube + Instagram) ================= */
async function apiAnalytics(env, b) {
  const platform = str(b.platform, 20) || 'youtube';
  const language = str(b.language, 40) || 'Hinglish';

  if (platform === 'youtube') {
    if (!env.YOUTUBE_API_KEY) {
      return json({ error: 'YOUTUBE_API_KEY missing — Guide Step 7 follow karo (bilkul free hai).' });
    }
    const target = str(b.target, 200);
    if (!target) return json({ error: 'Channel handle (@name), channel ID (UC...) ya video link daalo' });
    const keyParam = '&key=' + encodeURIComponent(env.YOUTUBE_API_KEY);

    // Video link?
    const vm = target.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/);
    if (vm) {
      const res = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=' + vm[1] + keyParam);
      const data = await res.json();
      if (data.error) return json({ error: 'YouTube: ' + ((data.error.message || 'error')) });
      if (!data.items || !data.items.length) return json({ error: 'Video nahi mila — link check karo' });
      const s = data.items[0].snippet, st = data.items[0].statistics;
      const stats = {
        type: 'video',
        title: s.title,
        channel: s.channelTitle,
        views: Number(st.viewCount || 0),
        likes: Number(st.likeCount || 0),
        comments: Number(st.commentCount || 0),
        published: String(s.publishedAt || '').slice(0, 10)
      };
      const tips = await aiRun(env, [{ role: 'user', content:
        'YouTube video ki analytics Hinglish me analyse karo (markdown, max 220 words): performance verdict, ' +
        'engagement analysis, aur 3 growth tips.\nTitle: ' + stats.title + '\nViews: ' + stats.views +
        ' | Likes: ' + stats.likes + ' | Comments: ' + stats.comments +
        ' | Like-rate: ' + (100 * stats.likes / Math.max(stats.views, 1)).toFixed(2) + '% | Published: ' + stats.published
      }], 900);
      return json({ platform: 'youtube', stats: stats, tips: tips });
    }

    // Channel
    let ch = null;
    if (/^UC[\w-]{22}$/.test(target)) {
      const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=' + target + keyParam);
      const data = await res.json();
      ch = data.items && data.items[0];
    }
    if (!ch) {
      const handle = target.replace(/^@/, '');
      const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forHandle=' + encodeURIComponent(handle) + keyParam);
      const data = await res.json();
      ch = data.items && data.items[0];
    }
    if (!ch) {
      const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forUsername=' + encodeURIComponent(target.replace(/^@/, '')) + keyParam);
      const data = await res.json();
      ch = data.items && data.items[0];
    }
    if (!ch) return json({ error: 'Channel nahi mila — @handle ya UC... ID check karo' });

    const stats = {
      type: 'channel',
      title: ch.snippet.title,
      subs: Number(ch.statistics.subscriberCount || 0),
      views: Number(ch.statistics.viewCount || 0),
      videos: Number(ch.statistics.videoCount || 0),
      published: String(ch.snippet.publishedAt || '').slice(0, 10)
    };
    const tips = await aiRun(env, [{ role: 'user', content:
      'YouTube channel ki analytics Hinglish me analyse karo (markdown, max 220 words): overall verdict, ' +
      'avg views per video, aur 5 specific actionable growth tips.\nChannel: ' + stats.title +
      '\nSubscribers: ' + stats.subs + ' | Total views: ' + stats.views + ' | Videos: ' + stats.videos +
      ' | Avg views/video: ' + Math.round(stats.views / Math.max(stats.videos, 1)) + ' | Started: ' + stats.published
    }], 900);
    return json({ platform: 'youtube', stats: stats, tips: tips });
  }

  // Instagram
  if (!env.IG_TOKEN || !env.IG_USER_ID) {
    return json({ error: 'Instagram token missing — Guide Step 8 (optional). Tab tak Captions/Ideas/Schedule tools use karo — wo bina token chalte hain.' });
  }
  const base = 'https://graph.facebook.com/v21.0/' + env.IG_USER_ID;
  const tok = '&access_token=' + encodeURIComponent(env.IG_TOKEN);
  const res = await fetch(base + '?fields=username,followers_count,media_count,profile_picture_url' + tok);
  const data = await res.json();
  if (data.error) return json({ error: 'Instagram: ' + ((data.error.message || 'error')) + ' (token expire hua ho sakta hai — naya banao)' });

  let recent = [];
  try {
    const res2 = await fetch(base + '/media?fields=caption,like_count,comments_count,timestamp,media_type&limit=5' + tok);
    const data2 = await res2.json();
    recent = (data2.data || []).map(function (m) {
      return { caption: String(m.caption || '').slice(0, 90), likes: m.like_count || 0, comments: m.comments_count || 0, time: String(m.timestamp || '').slice(0, 10), type: m.media_type || '' };
    });
  } catch (e) {}

  const avgLikes = recent.length ? Math.round(recent.reduce(function (s, m) { return s + m.likes; }, 0) / recent.length) : 0;
  const engagement = data.followers_count ? Number((100 * avgLikes / data.followers_count).toFixed(2)) : 0;
  const stats = {
    type: 'profile',
    username: data.username,
    followers: data.followers_count,
    posts: data.media_count,
    recent: recent,
    avgLikes: avgLikes,
    engagement: engagement
  };
  const tips = await aiRun(env, [{ role: 'user', content:
    'Instagram profile ki analytics Hinglish me analyse karo (markdown, max 220 words): verdict, engagement rate ' +
    'kaisa hai (avg likes/followers), recent posts pattern, aur 5 growth tips.\nUsername: @' + stats.username +
    '\nFollowers: ' + stats.followers + ' | Posts: ' + stats.posts + ' | Avg likes (last 5): ' + stats.avgLikes +
    ' | Engagement: ' + stats.engagement + '%\nRecent posts (likes):\n' +
    recent.map(function (m) { return '- [' + m.likes + ' likes] ' + (m.caption || '(no caption)'); }).join('\n')
  }], 900);
  return json({ platform: 'instagram', stats: stats, tips: tips });
}

/* ================= REMINDERS ================= */
async function apiReminder(env, b) {
  if (!env.KV) {
    throw new Error('KV binding nahi mila. Fix: Worker > Settings > Bindings > Add > KV namespace > naam "KV" (Guide Step 5).');
  }
  const key = 'reminders';
  let list = [];
  const raw = await env.KV.get(key);
  if (raw) { try { list = JSON.parse(raw) || []; } catch (e) { list = []; } }

  if (b.action === 'add') {
    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: str(b.title, 200),
      time: str(b.time, 20),
      done: false,
      notified: false
    };
    if (!item.title) return json({ error: 'Reminder ka title likho' });
    if (!item.time) return json({ error: 'Date + time chuno' });
    list.push(item);
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'time') });
  }
  if (b.action === 'delete') {
    list = list.filter(function (x) { return x.id !== b.id; });
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'time') });
  }
  if (b.action === 'done') {
    list = list.map(function (x) { if (x.id === b.id) { x.done = true; } return x; });
    await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, list: sortItems(list, 'time') });
  }
  if (b.action === 'check') {
    const now = Date.now();
    let changed = false;
    list.forEach(function (x) {
      if (!x.done && !x.notified && new Date(x.time).getTime() <= now) { x.notified = true; changed = true; }
    });
    if (changed) await env.KV.put(key, JSON.stringify(list));
    return json({ ok: true, due: list.filter(function (x) { return x.notified && !x.done; }).length });
  }
  return json({ list: sortItems(list, 'time') });
}

/* ================= DASHBOARD (HTML + CSS) ================= */
const HTML_PAGE = `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mera AI Agent</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif;
    background: #070b14; color: #e6ecff; min-height: 100vh;
  }
  header {
    position: sticky; top: 0; z-index: 10;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 18px; background: rgba(7,11,20,.88);
    border-bottom: 1px solid #1e2a44;
  }
  .brand { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .logo {
    width: 42px; height: 42px; border-radius: 12px; flex: 0 0 auto;
    background: linear-gradient(135deg,#6366f1,#a855f7);
    display: flex; align-items: center; justify-content: center; font-size: 22px;
  }
  h1 { font-size: 18px; margin: 0; white-space: nowrap; }
  .brand p { margin: 2px 0 0; font-size: 11px; color: #8fa0c2; }
  .head-right { display: flex; align-items: center; gap: 10px; }
  select, input, textarea {
    background: #0e1526; border: 1px solid #1e2a44; color: #e6ecff;
    border-radius: 10px; padding: 10px 12px; font-size: 14px; outline: none; font-family: inherit;
  }
  select:focus, input:focus, textarea:focus { border-color: #6366f1; }
  .wide { width: 100%; }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: #f87171; display: inline-block; }
  .dot.on { background: #34d399; box-shadow: 0 0 8px rgba(52,211,153,.6); }
  .banner {
    max-width: 1080px; margin: 12px auto 0; padding: 12px 16px; border-radius: 12px;
    background: linear-gradient(90deg, #7c2d12, #92400e); color: #ffedd5;
    font-size: 14px; display: none;
  }
  .banner a { color: #fde68a; }
  .tabs { display: flex; gap: 8px; max-width: 1080px; margin: 14px auto 0; padding: 0 16px; overflow-x: auto; }
  .tab {
    flex: 0 0 auto; background: #0e1526; border: 1px solid #1e2a44; color: #8fa0c2;
    padding: 10px 16px; border-radius: 12px; cursor: pointer; font-size: 14px; font-family: inherit;
  }
  .tab.active { background: linear-gradient(135deg,#6366f1,#a855f7); color: #fff; border-color: transparent; }
  main { max-width: 1080px; margin: 0 auto; padding: 16px; }
  .panel { display: none; }
  .panel.active { display: block; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .card {
    background: #0e1526; border: 1px solid #1e2a44; border-radius: 16px;
    padding: 16px; margin-bottom: 14px;
  }
  .card h3 { margin: 0 0 6px; font-size: 16px; }
  .sub { color: #8fa0c2; font-size: 12.5px; margin: 0 0 12px; line-height: 1.55; }
  label { display: block; font-size: 12px; color: #8fa0c2; margin: 10px 0 4px; }
  textarea { resize: vertical; }
  .btn {
    background: #131d33; color: #e6ecff; border: 1px solid #2a3a5e;
    padding: 10px 16px; border-radius: 10px; cursor: pointer; font-size: 14px; font-family: inherit;
  }
  .btn:hover { border-color: #6366f1; }
  .btn.grad { background: linear-gradient(135deg,#6366f1,#a855f7); border: none; }
  .btn:disabled { opacity: .5; cursor: not-allowed; }
  .btn.sm { padding: 6px 10px; font-size: 12px; }
  .mini {
    background: none; border: 1px solid #2a3a5e; color: #8fa0c2;
    padding: 5px 10px; border-radius: 8px; cursor: pointer; font-size: 11.5px; font-family: inherit;
  }
  .mini:hover { color: #e6ecff; border-color: #6366f1; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .res {
    margin-top: 12px; padding: 12px; background: #0a1120; border: 1px solid #1e2a44;
    border-radius: 12px; font-size: 13.5px; line-height: 1.65; display: none; overflow-x: auto;
  }
  pre {
    margin: 0 0 8px; white-space: pre-wrap; word-break: break-word;
    font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; color: #c7d2fe;
  }
  code {
    background: #131d33; padding: 1px 5px; border-radius: 5px;
    font-family: ui-monospace, Consolas, monospace; font-size: 12.5px;
  }
  .stat {
    display: inline-block; background: #131d33; border: 1px solid #2a3a5e;
    border-radius: 10px; padding: 6px 12px; margin: 3px 3px 3px 0; font-size: 13px;
  }
  .stat b { color: #a5b4fc; }
  .chat-box {
    height: 46vh; min-height: 280px; overflow-y: auto; background: #0a1120;
    border: 1px solid #1e2a44; border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .msg { max-width: 85%; padding: 10px 14px; border-radius: 14px; font-size: 14px; line-height: 1.55; }
  .msg.user {
    align-self: flex-end; background: linear-gradient(135deg,#6366f1,#a855f7);
    border-bottom-right-radius: 4px; white-space: pre-wrap;
  }
  .msg.ai { align-self: flex-start; background: #131d33; border: 1px solid #2a3a5e; border-bottom-left-radius: 4px; }
  .chat-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
  .chips { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0; }
  .chip {
    background: #0e1526; border: 1px solid #2a3a5e; color: #8fa0c2;
    border-radius: 999px; padding: 6px 12px; font-size: 12px; cursor: pointer; font-family: inherit;
  }
  .chip:hover { color: #e6ecff; border-color: #6366f1; }
  .chat-input-row { display: flex; gap: 8px; align-items: flex-end; }
  .chat-input-row textarea { flex: 1; }
  .item {
    background: #0a1120; border: 1px solid #1e2a44; border-radius: 12px;
    padding: 10px 12px; margin-bottom: 8px; font-size: 13.5px; line-height: 1.55;
  }
  .item .meta { color: #8fa0c2; font-size: 11.5px; margin-top: 4px; }
  .item.done { opacity: .55; }
  .item.done .t { text-decoration: line-through; }
  .item.overdue { border-color: #f87171; }
  .badge {
    display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px;
    background: #131d33; border: 1px solid #2a3a5e; margin-right: 6px; vertical-align: middle;
  }
  .ok { color: #34d399; } .bad { color: #f87171; } .warnC { color: #fbbf24; }
  table.t { width: 100%; border-collapse: collapse; font-size: 13px; }
  .t th, .t td { border: 1px solid #1e2a44; padding: 8px 10px; text-align: left; }
  .t th { background: #131d33; }
  footer { text-align: center; color: #8fa0c2; font-size: 12px; padding: 20px 0 30px; }
  hr { border: none; border-top: 1px solid #1e2a44; margin: 14px 0; }
  @media (max-width: 640px) {
    .grid2 { grid-template-columns: 1fr; }
    .msg { max-width: 92%; }
    .chat-box { height: 52vh; }
    h1 { font-size: 15px; }
    .brand p { display: none; }
  }
</style>
</head>
<body>

<header>
  <div class="brand">
    <div class="logo">🤖</div>
    <div>
      <h1>Mera AI Agent</h1>
      <p>Chat • GitHub • Instagram • YouTube • Reminders — sab ek jagah</p>
    </div>
  </div>
  <div class="head-right">
    <select id="langSel" title="AI kis bhasha me jawab de">
      <option value="Auto">🌐 Auto</option>
      <option value="Hinglish">Hinglish</option>
      <option value="Hindi (Devanagari)">हिन्दी</option>
      <option value="English">English</option>
      <option value="Marathi">मराठी</option>
      <option value="Tamil">தமிழ்</option>
      <option value="Telugu">తెలుగు</option>
      <option value="Bengali">বাংলা</option>
      <option value="Gujarati">ગુજરાતી</option>
      <option value="Punjabi">ਪੰਜਾਬੀ</option>
      <option value="Urdu">اردو</option>
      <option value="Spanish">Español</option>
      <option value="French">Français</option>
      <option value="German">Deutsch</option>
      <option value="Arabic">العربية</option>
      <option value="Japanese">日本語</option>
    </select>
    <span id="statusDot" class="dot" title="Server status"></span>
  </div>
</header>

<div id="dueBanner" class="banner"></div>

<nav class="tabs">
  <button class="tab active" data-tab="chat">💬 Chat</button>
  <button class="tab" data-tab="github">🐙 GitHub</button>
  <button class="tab" data-tab="social">📱 Social</button>
  <button class="tab" data-tab="remind">⏰ Reminders</button>
  <button class="tab" data-tab="setup">🛠️ Setup</button>
</nav>

<main>

<!-- ================= CHAT ================= -->
<section id="tab-chat" class="panel active">
  <div class="card">
    <div class="chat-head">
      <span class="sub" style="margin:0">AI se kuch bhi pucho — wo purani baatein yaad rakhta hai 💾</span>
      <button id="clearMem" class="mini">🧹 Memory clear</button>
    </div>
    <div id="chatBox" class="chat-box">
      <div class="msg ai">Namaste! 🙏 Main tumhara personal AI agent hoon — Cloudflare par free me chal raha hoon.<br><br>
      Main yeh sab kar sakta hoon:<br>
      • ✍️ Captions, bio, email, script — kuch bhi likhwao<br>
      • 💻 Coding doubts clear karwao<br>
      • 🎯 Planning aur ideas banao<br>
      • 🐙 Upar <b>GitHub</b> tab se repo ka README, report, commit, issues — sab automate karwao<br>
      • 📱 <b>Social</b> tab se Instagram/YouTube content + analytics<br>
      • ⏰ <b>Reminders</b> tab se kaam yaad dilwao<br><br>
      Bolo, kya karna hai? 😄</div>
    </div>
    <div class="chips">
      <button class="chip" data-t="Tumhe detail me batao tum kya-kya kar sakte ho?">Kya-kya kar sakte ho?</button>
      <button class="chip" data-t="Mere Instagram bio likh ke do — travel aur photography pasand hai">Instagram bio likho</button>
      <button class="chip" data-t="Ek chhoti si YouTube video ka script likho — topic: students ke liye 5 free AI tools">Video script likho</button>
    </div>
    <div class="chat-input-row">
      <textarea id="chatInput" rows="1" placeholder="Message likho... (Enter = bhejo, Shift+Enter = nayi line)"></textarea>
      <button id="sendBtn" class="btn grad">➤</button>
    </div>
  </div>
</section>

<!-- ================= GITHUB ================= -->
<section id="tab-github" class="panel">
  <div class="card">
    <h3>🐙 GitHub Repo</h3>
    <p class="sub">Neeche repo daalo (owner/repo ya pura link). Saare tools usi repo par chalenge. GITHUB_TOKEN set hona chahiye (Setup tab me check karo).</p>
    <input id="repoInput" class="wide" placeholder="owner/repo — jaise: zaid/meri-app ya https://github.com/zaid/meri-app">
  </div>
  <div class="grid2">
    <div class="card">
      <h3>📄 README Bot</h3>
      <p class="sub">Repo dekh kar professional README.md banata hai. Ek click me commit bhi kar do.</p>
      <button id="readmeBtn" class="btn grad">✨ README banao</button>
      <div id="readmeRes" class="res"></div>
      <div class="row" style="margin-top:10px">
        <button id="readmeCommit" class="btn" style="display:none">🚀 README.md commit karo</button>
      </div>
    </div>
    <div class="card">
      <h3>📊 Repo Report</h3>
      <p class="sub">Stars, forks, commits, issues — sab stats + AI ka health report.</p>
      <button id="reportBtn" class="btn grad">📈 Report nikalo</button>
      <div id="reportRes" class="res"></div>
    </div>
    <div class="card">
      <h3>✍️ AutoCommit</h3>
      <p class="sub">Koi bhi file likh ke seedha repo me commit karo (nayi file ya existing update).</p>
      <label>File path</label>
      <input id="acPath" class="wide" placeholder="docs/notes.md">
      <label>Commit message (optional)</label>
      <input id="acMsg" class="wide" placeholder="Notes update via Mera AI Agent">
      <label>File content</label>
      <textarea id="acContent" class="wide" rows="6" placeholder="# Mere notes&#10;Yahan content likho..."></textarea>
      <div class="row" style="margin-top:10px">
        <button id="acBtn" class="btn grad">💾 Commit karo</button>
      </div>
      <div id="acRes" class="res"></div>
    </div>
    <div class="card">
      <h3>🐛 Issues Manager</h3>
      <p class="sub">Open issues dekho + AI triage (kya pehle fix karna hai). Naya issue bhi banao — body AI se likhwa lo.</p>
      <button id="issueListBtn" class="btn grad">🔍 Issues + AI triage</button>
      <div id="issueRes" class="res"></div>
      <hr>
      <label>Naya issue — title</label>
      <input id="issueTitle" class="wide" placeholder="Login button kaam nahi kar raha">
      <label>Extra detail (optional)</label>
      <textarea id="issueDesc" class="wide" rows="3" placeholder="Kya hua, kahan hua, steps..."></textarea>
      <div class="row" style="margin-top:10px">
        <button id="issueAiBtn" class="btn grad">🤖 AI se likhwa ke bhejo</button>
        <button id="issueCreateBtn" class="btn">✍️ Seedha bhejo</button>
      </div>
      <div id="issueFormRes" class="res"></div>
    </div>
  </div>
</section>

<!-- ================= SOCIAL ================= -->
<section id="tab-social" class="panel">
  <div class="grid2">
    <div class="card">
      <h3>✨ Caption Generator</h3>
      <p class="sub">3 viral-ready captions + 15 hashtags. Instagram aur YouTube dono ke liye.</p>
      <label>Platform</label>
      <select id="capPlatform" class="wide">
        <option>Instagram</option>
        <option>YouTube</option>
        <option>YouTube Shorts</option>
      </select>
      <label>Tone</label>
      <select id="capTone" class="wide">
        <option>Fun</option>
        <option>Professional</option>
        <option>Emotional</option>
        <option>Bold</option>
        <option>Viral/Catchy</option>
      </select>
      <label>Topic (kis baare me post hai?)</label>
      <textarea id="capTopic" class="wide" rows="3" placeholder="Manali trip ki photo, sunset ke saath"></textarea>
      <div class="row" style="margin-top:10px">
        <button id="capBtn" class="btn grad">🎬 Captions banao</button>
      </div>
      <div id="capRes" class="res"></div>
    </div>
    <div class="card">
      <h3>💡 Content Ideas</h3>
      <p class="sub">Apni niche ke liye 2 hafte ke content ideas — format + timing ke saath.</p>
      <label>Platform</label>
      <select id="ideaPlatform" class="wide">
        <option>Instagram</option>
        <option>YouTube</option>
        <option>YouTube Shorts</option>
      </select>
      <label>Niche / topic</label>
      <input id="ideaNiche" class="wide" placeholder="tech reviews / fitness / cooking / vlogs...">
      <div class="row" style="margin-top:10px">
        <button id="ideaBtn" class="btn grad">🧠 Ideas do</button>
      </div>
      <div id="ideaRes" class="res"></div>
    </div>
    <div class="card">
      <h3>📅 Post Schedule</h3>
      <p class="sub">Posts plan karo — date, platform, caption. Dashboard kholte hi yaad dilayega.</p>
      <label>Platform</label>
      <select id="schPlatform" class="wide">
        <option>Instagram</option>
        <option>YouTube</option>
        <option>YouTube Shorts</option>
        <option>Both</option>
      </select>
      <label>Kab post karna hai?</label>
      <input id="schTime" type="datetime-local" class="wide">
      <label>Caption</label>
      <textarea id="schCaption" class="wide" rows="4" placeholder="Caption paste karo (ya Caption Generator se banao)"></textarea>
      <div class="row" style="margin-top:10px">
        <button id="schAddBtn" class="btn grad">➕ Schedule me daalo</button>
      </div>
      <div id="schList" style="margin-top:12px"></div>
    </div>
    <div class="card">
      <h3>📈 Analytics</h3>
      <p class="sub">YouTube: subs, views, video stats + AI growth tips. Instagram: followers, engagement (token chahiye — Setup tab dekho).</p>
      <div class="row">
        <button id="ytBtn" class="btn grad">▶️ YouTube</button>
        <button id="igBtn" class="btn">📸 Instagram</button>
      </div>
      <label id="anaLabel">Channel handle / ID / video link</label>
      <input id="anaTarget" class="wide" placeholder="@mynamespace ya UCxxxx ya youtu.be/xxxx">
      <div class="row" style="margin-top:10px">
        <button id="anaGoBtn" class="btn grad">📊 Stats nikalo</button>
      </div>
      <div id="anaRes" class="res"></div>
    </div>
  </div>
</section>

<!-- ================= REMINDERS ================= -->
<section id="tab-remind" class="panel">
  <div class="card">
    <h3>⏰ Naya Reminder</h3>
    <p class="sub">Dashboard kholte hi due reminders upar banner me dikhenge. (Phone push notification ke liye Telegram bot — guide ke Phase 2 ideas dekho.)</p>
    <label>Kya yaad dilana hai?</label>
    <input id="remTitle" class="wide" placeholder="Repo ka report LinkedIn par post karna hai">
    <label>Kab?</label>
    <input id="remTime" type="datetime-local" class="wide">
    <div class="row" style="margin-top:10px">
      <button id="remAddBtn" class="btn grad">➕ Reminder set karo</button>
    </div>
  </div>
  <div class="card">
    <h3>📋 Mere Reminders</h3>
    <div id="remList"></div>
  </div>
</section>

<!-- ================= SETUP ================= -->
<section id="tab-setup" class="panel">
  <div class="card">
    <h3>🩺 Setup Health Check</h3>
    <p class="sub">Har cheez green honi chahiye. Red ho to <b>AI-Agent-Setup-Guide.pdf</b> ka corresponding step follow karo — sab step-by-step likha hai.</p>
    <div id="setupChecks"></div>
  </div>
  <div class="card">
    <h3>📖 Quick Fix Guide</h3>
    <p class="sub">Agar kuch red hai to ye karo (Cloudflare dashboard me):</p>
    <table class="t">
      <tr><th>Kya missing hai</th><th>Kahan jao</th><th>Kya karo</th></tr>
      <tr><td>Workers AI (AI)</td><td>Worker → Settings → Bindings</td><td>Add → Workers AI → naam: <code>AI</code></td></tr>
      <tr><td>KV storage</td><td>Storage &amp; Databases → KV</td><td>Namespace banao → Worker Bindings me naam: <code>KV</code></td></tr>
      <tr><td>GITHUB_TOKEN</td><td>Settings → Variables &amp; Secrets</td><td>Add → Secret → naam: <code>GITHUB_TOKEN</code></td></tr>
      <tr><td>YOUTUBE_API_KEY</td><td>Settings → Variables &amp; Secrets</td><td>Add → Secret → naam: <code>YOUTUBE_API_KEY</code></td></tr>
      <tr><td>IG_TOKEN + IG_USER_ID</td><td>Settings → Variables &amp; Secrets</td><td>2 secrets: <code>IG_TOKEN</code>, <code>IG_USER_ID</code></td></tr>
    </table>
  </div>
  <div class="card">
    <h3>📏 Free Plan Limits (roz)</h3>
    <p class="sub">Free plan me sab kuch daily reset hota hai — personal use ke liye kaafi hai:</p>
    <table class="t">
      <tr><th>Cheez</th><th>Free limit</th></tr>
      <tr><td>Worker requests</td><td>100,000 / din</td></tr>
      <tr><td>AI neurons (Llama 3.3 70B)</td><td>10,000 / din</td></tr>
      <tr><td>KV reads / writes</td><td>100,000 / 1,000 per din</td></tr>
      <tr><td>GitHub API</td><td>5,000 / ghanta</td></tr>
      <tr><td>YouTube Data API</td><td>10,000 units / din</td></tr>
    </table>
  </div>
</section>

</main>

<footer>Mera AI Agent v1.0 • Cloudflare Workers par free me chal raha hai ⚡<br>Deploy + setup guide: <b>AI-Agent-Setup-Guide.pdf</b></footer>

<script>
/* ---------------- client helpers ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) {
  const d = document.createElement('div');
  d.textContent = (s == null ? '' : String(s));
  return d.innerHTML;
}
function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }
function lang() { return $('langSel').value; }

let SESSION = 's-' + Math.random().toString(36).slice(2, 10);
try {
  const saved = localStorage.getItem('agent_session');
  if (saved) { SESSION = saved; } else { localStorage.setItem('agent_session', SESSION); }
} catch (e) {}

async function api(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  let d = {};
  try { d = await r.json(); } catch (e) { d = { error: 'Server se galat jawab aaya (HTTP ' + r.status + ')' }; }
  return d;
}
function busy(btn, on) {
  if (!btn) return;
  if (on) {
    btn.dataset.old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '⏳ ho raha hai...';
  } else {
    btn.disabled = false;
    btn.innerHTML = btn.dataset.old || '';
  }
}
function mdRender(t) {
  let s = esc(t);
  s = s.replace(/\`\`\`([\s\S]*?)\`\`\`/g, function (m, c) { return '<pre>' + c.trim() + '</pre>'; });
  s = s.replace(/\`([^\`\n]+)\`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/^#{1,4} (.+)$/gm, '<b>$1</b>');
  s = s.replace(/^[-*] (.+)$/gm, '&bull; $1');
  s = s.replace(/\n/g, '<br>');
  return s;
}
function showRes(el, html) { el.style.display = 'block'; el.innerHTML = html; }
function showError(el, msg) { showRes(el, '<span class="bad">⚠️ ' + esc(msg) + '</span>'); }
function copyText(t) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t);
  }
}
function wireCopies(container) {
  container.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () { copyText(b.dataset.copy); b.innerHTML = '✅ copied'; setTimeout(function () { b.innerHTML = '📋 copy'; }, 1200); });
  });
}
function fmtTime(t) { return esc(String(t).replace('T', ' • ')); }

/* ---------------- tabs ---------------- */
document.querySelectorAll('.tab').forEach(function (t) {
  t.addEventListener('click', function () {
    document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('active'); });
    document.querySelectorAll('.panel').forEach(function (x) { x.classList.remove('active'); });
    t.classList.add('active');
    $('tab-' + t.dataset.tab).classList.add('active');
  });
});

/* ---------------- chat ---------------- */
function addMsg(who, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + who;
  div.innerHTML = who === 'user' ? esc(text) : mdRender(text);
  $('chatBox').appendChild(div);
  $('chatBox').scrollTop = $('chatBox').scrollHeight;
  return div;
}
async function sendChat(preset) {
  const inp = $('chatInput');
  const msg = (preset || inp.value).trim();
  if (!msg || $('sendBtn').disabled) return;
  inp.value = '';
  inp.style.height = 'auto';
  addMsg('user', msg);
  const wait = addMsg('ai', '⏳ soch raha hoon...');
  $('sendBtn').disabled = true;
  const d = await api('/api/chat', { message: msg, sessionId: SESSION, language: lang() });
  wait.remove();
  if (d.reply) addMsg('ai', d.reply);
  else addMsg('ai', '⚠️ ' + (d.error || 'Kuch gadbad hui — dobara try karo'));
  $('sendBtn').disabled = false;
  inp.focus();
}
$('sendBtn').addEventListener('click', function () { sendChat(); });
$('chatInput').addEventListener('keydown', function (e) {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
});
$('chatInput').addEventListener('input', function () {
  this.style.height = 'auto';
  this.style.height = Math.min(this.scrollHeight, 160) + 'px';
});
document.querySelectorAll('.chip').forEach(function (c) {
  c.addEventListener('click', function () { sendChat(c.dataset.t); });
});
$('clearMem').addEventListener('click', async function () {
  await api('/api/memory', { sessionId: SESSION });
  $('chatBox').innerHTML = '';
  addMsg('ai', '🧹 Memory clear ho gayi! Naye sire se baat karte hain — bolo, kya plan hai?');
});

/* ---------------- github ---------------- */
function repo() { return $('repoInput').value.trim(); }
function needRepo() {
  if (!repo()) { alert('Pehle upar repo daalo (owner/repo)'); return true; }
  return false;
}

$('readmeBtn').addEventListener('click', async function () {
  if (needRepo()) return;
  busy(this, true);
  const d = await api('/api/github/readme', { repo: repo() });
  busy(this, false);
  const res = $('readmeRes');
  if (d.error) { showError(res, d.error); $('readmeCommit').style.display = 'none'; return; }
  window.LAST_README = d.markdown || '';
  showRes(res,
    '<div style="margin-bottom:8px">' + (d.exists
      ? '<span class="warnC">📄 Is repo me pehle se README.md hai — commit karoge to UPDATE ho jayega.</span>'
      : '<span class="ok">📄 Is repo me abhi README nahi hai — commit karoge to nayi banegi.</span>') + '</div>' +
    '<pre>' + esc(window.LAST_README) + '</pre>' +
    '<button class="btn sm" data-copy="' + escAttr(window.LAST_README) + '">📋 copy</button>');
  wireCopies(res);
  $('readmeCommit').style.display = 'inline-block';
});

$('readmeCommit').addEventListener('click', async function () {
  if (needRepo() || !window.LAST_README) return;
  busy(this, true);
  const d = await api('/api/github/commit', {
    repo: repo(), path: 'README.md', content: window.LAST_README,
    message: 'docs: README update via Mera AI Agent'
  });
  busy(this, false);
  const res = $('readmeRes');
  if (d.error) { showError(res, d.error); return; }
  showRes(res, '<span class="ok">🎉 ' + (d.updated ? 'README.md update' : 'README.md create') + ' ho gaya!</span> <a style="color:#a5b4fc" href="' + escAttr(d.url) + '" target="_blank">GitHub par dekho ↗</a>');
});

$('reportBtn').addEventListener('click', async function () {
  if (needRepo()) return;
  busy(this, true);
  const d = await api('/api/github/report', { repo: repo() });
  busy(this, false);
  const res = $('reportRes');
  if (d.error) { showError(res, d.error); return; }
  const s = d.stats || {};
  let html = '<div>' +
    '<span class="stat">⭐ <b>' + esc(s.stars) + '</b> stars</span>' +
    '<span class="stat">🍴 <b>' + esc(s.forks) + '</b> forks</span>' +
    '<span class="stat">🐛 <b>' + esc(s.openIssues) + '</b> open issues</span>' +
    '<span class="stat">💻 <b>' + esc(s.language) + '</b></span>' +
    '<span class="stat">⚖️ <b>' + esc(s.license) + '</b></span>' +
    '<span class="stat">🕒 last push: <b>' + esc(s.pushedAt) + '</b></span>' +
    '</div>';
  if (d.commits && d.commits.length) {
    html += '<div style="margin-top:10px"><b>Recent commits:</b>';
    d.commits.forEach(function (c) {
      html += '<div class="item"><div class="t">' + esc(c.msg) + '</div><div class="meta">' + esc(c.date) + ' • ' + esc(c.author) + '</div></div>';
    });
    html += '</div>';
  }
  if (d.issues && d.issues.length) {
    html += '<div style="margin-top:8px"><b>Open issues:</b> ' + d.issues.slice(0, 5).map(function (i) {
      return '<a style="color:#a5b4fc" href="' + escAttr(i.url) + '" target="_blank">#' + i.number + '</a> ' + esc(i.title);
    }).join('<br>') + '</div>';
  }
  html += '<hr><div>' + mdRender(d.summary || '') + '</div>';
  showRes(res, html);
});

$('acBtn').addEventListener('click', async function () {
  if (needRepo()) return;
  busy(this, true);
  const d = await api('/api/github/commit', {
    repo: repo(), path: $('acPath').value, message: $('acMsg').value, content: $('acContent').value
  });
  busy(this, false);
  const res = $('acRes');
  if (d.error) { showError(res, d.error); return; }
  showRes(res, '<span class="ok">🎉 File ' + (d.updated ? 'update' : 'create') + ' ho gayi — commit live hai!</span> <a style="color:#a5b4fc" href="' + escAttr(d.url) + '" target="_blank">GitHub par dekho ↗</a>');
});

$('issueListBtn').addEventListener('click', async function () {
  if (needRepo()) return;
  busy(this, true);
  const d = await api('/api/github/issues', { repo: repo(), action: 'list' });
  busy(this, false);
  const res = $('issueRes');
  if (d.error) { showError(res, d.error); return; }
  let html = '<div><b>' + (d.issues.length) + ' open issues:</b></div>';
  d.issues.forEach(function (i) {
    html += '<div class="item"><div class="t"><a style="color:#a5b4fc" href="' + escAttr(i.url) + '" target="_blank">#' + i.number + '</a> ' + esc(i.title) + '</div>' +
      (i.labels && i.labels.length ? '<div class="meta">🏷️ ' + esc(i.labels.join(', ')) + '</div>' : '') + '</div>';
  });
  html += '<hr><div><b>🤖 AI Triage:</b><br>' + mdRender(d.triage || '') + '</div>';
  showRes(res, html);
});

async function createIssue(useAi, btn) {
  if (needRepo()) return;
  const title = $('issueTitle').value.trim();
  if (!title) { alert('Issue ka title likho'); return; }
  busy(btn, true);
  const d = await api('/api/github/issues', {
    repo: repo(), action: useAi ? 'ai-create' : 'create',
    title: title, desc: $('issueDesc').value, body: $('issueDesc').value
  });
  busy(btn, false);
  const res = $('issueFormRes');
  if (d.error) { showError(res, d.error); return; }
  showRes(res, '<span class="ok">🎉 Issue #' + d.number + ' ban gaya!</span> <a style="color:#a5b4fc" href="' + escAttr(d.url) + '" target="_blank">GitHub par dekho ↗</a>' + (d.body ? '<hr><pre>' + esc(d.body) + '</pre>' : ''));
}
$('issueAiBtn').addEventListener('click', function () { createIssue(true, this); });
$('issueCreateBtn').addEventListener('click', function () { createIssue(false, this); });

/* ---------------- social: captions ---------------- */
$('capBtn').addEventListener('click', async function () {
  busy(this, true);
  const d = await api('/api/social/captions', {
    platform: $('capPlatform').value, tone: $('capTone').value,
    topic: $('capTopic').value, language: lang()
  });
  busy(this, false);
  const res = $('capRes');
  if (d.error) { showError(res, d.error); return; }
  if (d.raw) { showRes(res, '<pre>' + esc(d.raw) + '</pre>'); return; }
  let html = '';
  d.captions.forEach(function (c, i) {
    html += '<div class="item"><div class="t">' + esc(c.text) + '</div><div class="meta">💡 ' + esc(c.style) + '</div>' +
      '<div style="margin-top:6px"><button class="btn sm" data-copy="' + escAttr(c.text) + '">📋 copy</button></div></div>';
  });
  if (d.hashtags && d.hashtags.length) {
    const tags = d.hashtags.join(' ');
    html += '<div class="item"><div class="meta">🏷️ HASHTAGS</div><div class="t">' + esc(tags) + '</div>' +
      '<div style="margin-top:6px"><button class="btn sm" data-copy="' + escAttr(tags) + '">📋 copy all</button></div></div>';
  }
  showRes(res, html);
  wireCopies(res);
});

/* ---------------- social: ideas ---------------- */
$('ideaBtn').addEventListener('click', async function () {
  busy(this, true);
  const d = await api('/api/social/ideas', {
    platform: $('ideaPlatform').value, niche: $('ideaNiche').value, language: lang()
  });
  busy(this, false);
  const res = $('ideaRes');
  if (d.error) { showError(res, d.error); return; }
  if (d.raw) { showRes(res, '<pre>' + esc(d.raw) + '</pre>'); return; }
  let html = '';
  d.ideas.forEach(function (c, i) {
    html += '<div class="item"><div class="t"><b>' + (i + 1) + '. ' + esc(c.title) + '</b> <span class="badge">' + esc(c.format) + '</span></div>' +
      '<div class="meta">' + esc(c.detail) + '</div>' +
      '<div class="meta">💡 ' + esc(c.why) + '</div>' +
      '<div class="meta">⏰ ' + esc(c.time) + '</div></div>';
  });
  showRes(res, html);
});

/* ---------------- social: schedule ---------------- */
function renderSchedule(list) {
  const el = $('schList');
  if (!list || !list.length) { el.innerHTML = '<div class="sub">Abhi kuch schedule nahi hai — upar se add karo 👆</div>'; return; }
  const now = Date.now();
  let html = '<b>Pending posts:</b>';
  list.forEach(function (x) {
    const due = !x.done && new Date(x.datetime).getTime() <= now;
    html += '<div class="item' + (x.done ? ' done' : '') + (due ? ' overdue' : '') + '">' +
      '<div class="t">' + (due ? '<span class="bad">🔔 TIME HO GAYA!</span> ' : '') + '<span class="badge">' + esc(x.platform) + '</span>' + esc(String(x.caption).slice(0, 140)) + '</div>' +
      '<div class="meta">📅 ' + fmtTime(x.datetime) + (x.notes ? ' • 📝 ' + esc(x.notes) : '') + '</div>' +
      '<div class="row" style="margin-top:6px">' +
      (x.done ? '' : '<button class="mini" data-schdone="' + escAttr(x.id) + '">✅ done</button>') +
      '<button class="mini" data-schdel="' + escAttr(x.id) + '">🗑️ delete</button></div></div>';
  });
  el.innerHTML = html;
  el.querySelectorAll('[data-schdone]').forEach(function (b) {
    b.addEventListener('click', async function () {
      const d = await api('/api/social/schedule', { action: 'done', id: b.dataset.schdone });
      if (d.list) renderSchedule(d.list);
    });
  });
  el.querySelectorAll('[data-schdel]').forEach(function (b) {
    b.addEventListener('click', async function () {
      const d = await api('/api/social/schedule', { action: 'delete', id: b.dataset.schdel });
      if (d.list) renderSchedule(d.list);
    });
  });
}
$('schAddBtn').addEventListener('click', async function () {
  busy(this, true);
  const d = await api('/api/social/schedule', {
    action: 'add', platform: $('schPlatform').value,
    datetime: $('schTime').value, caption: $('schCaption').value
  });
  busy(this, false);
  if (d.error) { alert(d.error); return; }
  $('schCaption').value = '';
  renderSchedule(d.list);
});

/* ---------------- social: analytics ---------------- */
let anaMode = 'youtube';
$('ytBtn').addEventListener('click', function () {
  anaMode = 'youtube';
  this.classList.add('grad'); $('igBtn').classList.remove('grad');
  $('anaLabel').textContent = 'Channel handle / ID / video link';
  $('anaTarget').placeholder = '@mynamespace ya UCxxxx ya youtu.be/xxxx';
  $('anaTarget').disabled = false;
});
$('igBtn').addEventListener('click', function () {
  anaMode = 'instagram';
  this.classList.add('grad'); $('ytBtn').classList.remove('grad');
  $('anaLabel').textContent = 'Instagram profile (token se auto-detect)';
  $('anaTarget').placeholder = 'Kuch mat likho — IG_USER_ID se auto';
  $('anaTarget').disabled = true;
});
$('anaGoBtn').addEventListener('click', async function () {
  busy(this, true);
  const d = await api('/api/social/analytics', { platform: anaMode, target: $('anaTarget').value });
  busy(this, false);
  const res = $('anaRes');
  if (d.error) { showError(res, d.error); return; }
  const s = d.stats || {};
  let html = '';
  if (d.platform === 'youtube') {
    if (s.type === 'channel') {
      html += '<div><b>📺 ' + esc(s.title) + '</b></div><div style="margin-top:6px">' +
        '<span class="stat">👥 <b>' + esc(s.subs) + '</b> subscribers</span>' +
        '<span class="stat">👁️ <b>' + esc(s.views) + '</b> views</span>' +
        '<span class="stat">🎬 <b>' + esc(s.videos) + '</b> videos</span>' +
        '<span class="stat">📊 avg: <b>' + esc(Math.round(s.views / Math.max(s.videos, 1))) + '</b> views/video</span></div>';
    } else {
      html += '<div><b>🎬 ' + esc(s.title) + '</b> <span class="meta">(' + esc(s.channel) + ')</span></div><div style="margin-top:6px">' +
        '<span class="stat">👁️ <b>' + esc(s.views) + '</b> views</span>' +
        '<span class="stat">👍 <b>' + esc(s.likes) + '</b> likes</span>' +
        '<span class="stat">💬 <b>' + esc(s.comments) + '</b> comments</span></div>';
    }
  } else {
    html += '<div><b>📸 @' + esc(s.username) + '</b></div><div style="margin-top:6px">' +
      '<span class="stat">👥 <b>' + esc(s.followers) + '</b> followers</span>' +
      '<span class="stat">🖼️ <b>' + esc(s.posts) + '</b> posts</span>' +
      '<span class="stat">❤️ avg <b>' + esc(s.avgLikes) + '</b> likes/post</span>' +
      '<span class="stat">📈 engagement: <b>' + esc(s.engagement) + '%</b></span></div>';
    if (s.recent && s.recent.length) {
      html += '<div style="margin-top:8px"><b>Recent posts:</b>';
      s.recent.forEach(function (m) {
        html += '<div class="item"><div class="t">' + esc(m.caption || '(no caption)') + '</div><div class="meta">' + esc(m.type) + ' • ' + esc(m.time) + ' • 👍 ' + m.likes + ' • 💬 ' + m.comments + '</div></div>';
      });
      html += '</div>';
    }
  }
  html += '<hr><div><b>🤖 AI Growth Tips:</b><br>' + mdRender(d.tips || '') + '</div>';
  showRes(res, html);
});

/* ---------------- reminders ---------------- */
function renderReminders(list) {
  const el = $('remList');
  if (!list || !list.length) { el.innerHTML = '<div class="sub">Koi reminder nahi — upar se add karo 👆</div>'; return; }
  const now = Date.now();
  let html = '';
  list.forEach(function (x) {
    const overdue = !x.done && new Date(x.time).getTime() <= now;
    html += '<div class="item' + (x.done ? ' done' : '') + (overdue ? ' overdue' : '') + '">' +
      '<div class="t">' + (overdue ? '<span class="bad">🔔 OVERDUE!</span> ' : '') + '<span class="' + (x.done ? 't' : '') + '">' + esc(x.title) + '</span></div>' +
      '<div class="meta">📅 ' + fmtTime(x.time) + '</div>' +
      '<div class="row" style="margin-top:6px">' +
      (x.done ? '' : '<button class="mini" data-remdone="' + escAttr(x.id) + '">✅ done</button>') +
      '<button class="mini" data-remdel="' + escAttr(x.id) + '">🗑️ delete</button></div></div>';
  });
  el.innerHTML = html;
  el.querySelectorAll('[data-remdone]').forEach(function (b) {
    b.addEventListener('click', async function () {
      const d = await api('/api/reminder', { action: 'done', id: b.dataset.remdone });
      if (d.list) { renderReminders(d.list); checkDue(d.list); }
    });
  });
  el.querySelectorAll('[data-remdel]').forEach(function (b) {
    b.addEventListener('click', async function () {
      const d = await api('/api/reminder', { action: 'delete', id: b.dataset.remdel });
      if (d.list) { renderReminders(d.list); checkDue(d.list); }
    });
  });
}
$('remAddBtn').addEventListener('click', async function () {
  busy(this, true);
  const d = await api('/api/reminder', { action: 'add', title: $('remTitle').value, time: $('remTime').value });
  busy(this, false);
  if (d.error) { alert(d.error); return; }
  $('remTitle').value = '';
  renderReminders(d.list);
  checkDue(d.list);
});

/* ---------------- due banner ---------------- */
function checkDue(list) {
  const now = Date.now();
  const due = (list || []).filter(function (x) { return !x.done && new Date(x.time).getTime() <= now; });
  const b = $('dueBanner');
  if (due.length) {
    b.style.display = 'block';
    b.innerHTML = '🔔 <b>' + due.length + ' reminder(s) due hain:</b> ' + due.slice(0, 3).map(function (x) { return esc(x.title); }).join(' • ') +
      ' — <a href="#" onclick="document.querySelector(\'[data-tab=remind]\').click(); return false;">Reminders tab dekho</a>';
  } else {
    b.style.display = 'none';
  }
}

/* ---------------- setup status ---------------- */
async function loadStatus() {
  const d = await api('/api/status', {});
  const dot = $('statusDot');
  const core = d.ai && d.kv;
  if (core) dot.classList.add('on');
  const checks = [
    { ok: d.ai, name: 'Workers AI (binding: AI)', hint: 'Guide Step 4 — Worker Settings > Bindings > Add > Workers AI', core: true },
    { ok: d.kv, name: 'KV Storage (binding: KV)', hint: 'Guide Step 5 — KV namespace banao + bind karo (memory/reminders ke liye)', core: true },
    { ok: d.github, name: 'GitHub token (GITHUB_TOKEN)', hint: 'Guide Step 6 — fine-grained token banao, secret me daalo', core: false },
    { ok: d.youtube, name: 'YouTube API key (YOUTUBE_API_KEY)', hint: 'Guide Step 7 — Google Cloud me free API key', core: false },
    { ok: d.instagram, name: 'Instagram token (IG_TOKEN + IG_USER_ID)', hint: 'Guide Step 8 — optional, Meta developer app se', core: false }
  ];
  let html = '';
  checks.forEach(function (c) {
    html += '<div class="item"><div class="t">' + (c.ok ? '<span class="ok">✅</span>' : (c.core ? '<span class="bad">❌</span>' : '<span class="warnC">⚪</span>')) + ' ' + esc(c.name) + '</div>' +
      (c.ok ? '' : '<div class="meta">' + esc(c.hint) + '</div>') + '</div>';
  });
  html += '<div class="sub" style="margin-top:10px">⚪ = optional (wo tool tab tak disabled rahega) • ❌ = zaroori (chat/memory ke liye chahiye)<br>🤖 AI model: ' + esc(d.model || '') + '</div>';
  $('setupChecks').innerHTML = html;
}

/* ---------------- init ---------------- */
(async function init() {
  loadStatus();
  const s = await api('/api/social/schedule', { action: 'list' });
  if (s.list) renderSchedule(s.list);
  const r = await api('/api/reminder', { action: 'list' });
  if (r.list) { renderReminders(r.list); checkDue(r.list); }
})();
</script>
</body>
</html>`;
