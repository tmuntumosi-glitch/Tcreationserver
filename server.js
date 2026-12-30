const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const APKS_DIR = path.join(__dirname, 'apks');
const APK_MIME = 'application/vnd.android.package-archive';

// Nettoie le slug pour bloquer toute traversée de dossier (../)
function sanitizeSlug(rawSlug) {
  return String(rawSlug || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '');
}

// Formate une taille en octets vers un format lisible (o, Ko, Mo)
function formatFileSize(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

// Lit un meta.json sans faire planter le serveur si le fichier est mal formé
function readPocketMeta(metaPath) {
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    return null;
  }
}

// Normalise une valeur pour la comparaison de coordonnées
function normalizeCoord(val) {
  return String(val || '').trim().toLowerCase();
}

// Cherche un fichier APK dans une poche (app.apk, <slug>.apk, ou tout .apk présent)
function findApkFileInPocket(folder, slug) {
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    return null;
  }

  const preferredNames = ['app.apk', `${slug}.apk`];
  for (const name of preferredNames) {
    const candidate = path.join(folder, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { filePath: candidate, downloadName: `${slug}.apk` };
    }
  }

  const entries = fs.readdirSync(folder);
  const apkEntry = entries.find((entry) => entry.toLowerCase().endsWith('.apk'));
  if (apkEntry) {
    const candidate = path.join(folder, apkEntry);
    if (fs.statSync(candidate).isFile()) {
      return { filePath: candidate, downloadName: apkEntry };
    }
  }

  return null;
}

// Coordonnées de secours en mémoire (si le dossier apks/ n'est pas présent sur l'hébergeur)
const MEMORY_POCKETS = {
  'apk-test': {
    meta: {
      name: 'APK Test (Poche Vide)',
      slug: 'apk-test',
      fileName: 'apk-test.apk',
      version: 'v1.0.0',
      points: '0 pts',
      plan: 'Test',
      desc: 'Poche vide de test en mémoire dans le serveur mono-fichier.',
      logo: '',
      photos: [],
      video: ''
    },
    hasFile: false
  }
};

// Inspecte une poche (disque + fallback mémoire) et calcule le poids réel du fichier
function inspectPocket(slug) {
  const folder = path.join(APKS_DIR, slug);
  const exists = fs.existsSync(folder) && fs.statSync(folder).isDirectory();
  const meta = readPocketMeta(path.join(folder, 'meta.json'));
  const mem = MEMORY_POCKETS[slug]?.meta || null;
  const baseMeta = meta || mem;
  const apkInfo = exists ? findApkFileInPocket(folder, slug) : null;

  let sizeBytes = null;
  if (apkInfo) {
    sizeBytes = fs.statSync(apkInfo.filePath).size;
  }

  return {
    slug,
    exists: exists || Boolean(mem),
    hasFile: Boolean(apkInfo),
    apkInfo,
    meta: baseMeta,
    fileName: apkInfo ? apkInfo.downloadName : (baseMeta?.fileName || null),
    version: baseMeta?.version || null,
    sizeBytes,
    sizeFormatted: sizeBytes !== null ? formatFileSize(sizeBytes) : (baseMeta?.sizeFormatted || null)
  };
}

// Vérifie les coordonnées envoyées par la page contre la poche réelle
function verifyPocketCoordinates(pocket, coords = {}) {
  const mismatches = [];
  const expectedFile = pocket.fileName ? normalizeCoord(pocket.fileName) : '';
  const expectedVersion = pocket.version ? normalizeCoord(pocket.version) : '';
  const expectedSizeBytes = typeof pocket.sizeBytes === 'number' ? pocket.sizeBytes : null;

  if (coords.fileName && expectedFile && normalizeCoord(coords.fileName) !== expectedFile) {
    mismatches.push('fileName');
  }
  if (coords.version && expectedVersion && normalizeCoord(coords.version) !== expectedVersion) {
    mismatches.push('version');
  }
  if (
    coords.sizeBytes !== undefined &&
    coords.sizeBytes !== null &&
    coords.sizeBytes !== '' &&
    expectedSizeBytes !== null
  ) {
    if (Number(coords.sizeBytes) !== expectedSizeBytes) {
      mismatches.push('sizeBytes');
    }
  }

  return {
    valid: mismatches.length === 0,
    mismatches
  };
}

// Portail HTML T.création intégré directement dans ce fichier
const PORTAL_HTML = `<!DOCTYPE html>
<html lang="fr" class="dark scroll-smooth">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>T.création | Innovons le monde</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
    <script>
        tailwind.config = {
            darkMode: 'class',
            theme: {
                extend: {
                    fontFamily: { sans: ['Inter', 'sans-serif'] },
                    colors: {
                        abyss: { 950: '#020617', 900: '#050b1f', 800: '#0b1636' },
                        electric: { 400: '#60a5fa', 500: '#3b82f6', 600: '#2563eb' },
                        neon: { 300: '#7dd3fc', 400: '#38bdf8', 500: '#00d4ff' },
                        silver: '#cbd5e1',
                        goldsub: '#d4af37',
                    }
                }
            }
        }
    </script>
    <style>
        body { background-color: #020617; color: #f8fafc; font-family: 'Inter', sans-serif; overflow-x: hidden; }
        #constellation-canvas { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0; pointer-events: none; }
        .glass-card {
            background: linear-gradient(145deg, rgba(11, 22, 54, 0.62) 0%, rgba(5, 11, 31, 0.78) 100%);
            backdrop-filter: blur(14px);
            border: 1px solid rgba(56, 189, 248, 0.14);
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
        }
        .btn-electric {
            background: linear-gradient(135deg, #00d4ff 0%, #2563eb 100%);
            box-shadow: 0 0 22px rgba(0, 212, 255, 0.32);
        }
        .text-electric-gradient {
            background: linear-gradient(135deg, #ffffff 0%, #7dd3fc 40%, #3b82f6 85%, #00d4ff 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }
    </style>
</head>
<body class="bg-abyss-950 text-slate-100 antialiased">
    <canvas id="constellation-canvas"></canvas>
    <div id="toast-container" class="fixed top-20 right-4 z-50 flex flex-col gap-2 pointer-events-none"></div>

    <header class="fixed top-0 left-0 right-0 z-40 bg-abyss-950/75 backdrop-blur-xl border-b border-neon-400/15">
        <div class="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
            <a href="#accueil" onclick="showTab('portail')" class="flex items-center gap-3">
                <span class="text-xl font-extrabold text-white">T<span class="text-neon-400">.</span>création</span>
            </a>
            <button type="button" onclick="showTab('tap')" class="px-3.5 py-1.5 rounded-xl bg-neon-500/15 border border-neon-400/40 text-neon-300 text-xs font-bold">
                <i class="fa-brands fa-android"></i> T.Ap
            </button>
        </div>
    </header>

    <div class="relative z-10">
        <main id="view-portail" class="pt-28 pb-20 px-4 max-w-4xl mx-auto text-center">
            <h1 class="text-5xl font-black text-electric-gradient mb-4">T.création</h1>
            <p class="text-slate-300 mb-8">Portail officiel & distribution APK via Render avec vérification des coordonnées.</p>
            <button type="button" onclick="showTab('tap')" class="px-8 py-3.5 rounded-xl btn-electric text-abyss-950 font-extrabold text-sm">
                Ouvrir le catalogue T.Ap
            </button>
        </main>

        <section id="view-tap" class="hidden min-h-screen pt-28 pb-20 px-4 max-w-5xl mx-auto">
            <div class="flex flex-wrap items-center justify-between gap-4 mb-8">
                <div>
                    <button type="button" onclick="showTab('portail')" class="text-xs text-slate-400 hover:text-neon-400 mb-2 block">← Retour</button>
                    <h2 class="text-3xl font-black text-white">T<span class="text-neon-400">.Ap</span> — Catalogue APK</h2>
                </div>
                <div class="flex items-center gap-2">
                    <span id="server-url-badge" class="px-3 py-2 rounded-xl bg-abyss-900 border border-neon-400/30 text-xs font-mono text-neon-300"></span>
                    <button type="button" onclick="openServerModal()" class="px-3 py-2 rounded-xl bg-abyss-900 border border-white/15 text-xs">Serveur</button>
                    <button type="button" onclick="openApkModal()" class="px-3 py-2 rounded-xl btn-electric text-abyss-950 text-xs font-extrabold">+ APK</button>
                </div>
            </div>
            <div id="tap-apk-list" class="space-y-6"></div>
        </section>
    </div>

    <div id="apk-modal" class="fixed inset-0 bg-black/80 z-50 hidden items-center justify-center p-4">
        <div class="bg-abyss-900 border border-neon-400/35 rounded-2xl w-full max-w-lg p-6">
            <h3 class="text-lg font-bold text-white mb-4">Ajouter un APK</h3>
            <form id="apk-form" onsubmit="saveApk(event)" class="space-y-3">
                <input type="text" required id="apk-name" placeholder="Nom (ex: Mon App)" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm">
                <div class="flex gap-2">
                    <input type="text" required id="apk-slug" placeholder="Slug / poche (ex: mon-app)" class="flex-1 bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm font-mono">
                    <button type="button" onclick="loadApkInfoFromServer()" class="px-3 py-2.5 rounded-xl bg-neon-500/20 border border-neon-400/40 text-neon-300 text-xs font-bold">Sync</button>
                </div>
                <input type="text" id="apk-file" placeholder="Nom du fichier (ex: mon-app.apk)" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm font-mono">
                <div class="grid grid-cols-2 gap-2">
                    <input type="text" id="apk-version" placeholder="Version (ex: v1.0.0)" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm">
                    <input type="text" id="apk-size" placeholder="Poids (auto via Sync)" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm">
                </div>
                <input type="hidden" id="apk-size-bytes">
                <input type="text" id="apk-plan" placeholder="Forfait" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm">
                <input type="text" id="apk-points" placeholder="Points" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm">
                <textarea id="apk-desc" rows="2" placeholder="Description" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm"></textarea>
                <div class="flex gap-2 pt-2">
                    <button type="button" onclick="closeModal('apk-modal')" class="flex-1 py-2.5 rounded-xl bg-abyss-800 text-sm">Annuler</button>
                    <button type="submit" class="flex-1 py-2.5 rounded-xl btn-electric text-abyss-950 text-sm font-extrabold">Enregistrer</button>
                </div>
            </form>
        </div>
    </div>

    <div id="server-modal" class="fixed inset-0 bg-black/80 z-50 hidden items-center justify-center p-4">
        <div class="bg-abyss-900 border border-neon-400/35 rounded-2xl w-full max-w-md p-6">
            <h3 class="text-lg font-bold text-white mb-3">URL du serveur Render</h3>
            <form onsubmit="saveServerUrl(event)" class="space-y-3">
                <input type="text" required id="server-url-input" class="w-full bg-abyss-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm font-mono">
                <div class="flex gap-2">
                    <button type="button" onclick="closeModal('server-modal')" class="flex-1 py-2.5 rounded-xl bg-abyss-800 text-sm">Annuler</button>
                    <button type="submit" class="flex-1 py-2.5 rounded-xl btn-electric text-abyss-950 text-sm font-extrabold">Sauvegarder</button>
                </div>
            </form>
        </div>
    </div>

    <script>
        const STORAGE_APK_KEY = 'tcreation_v5_apks';
        const STORAGE_SERVER_KEY = 'tcreation_v3_server_url';
        let serverBaseUrl = (localStorage.getItem(STORAGE_SERVER_KEY) || window.location.origin).replace(/\\/+$/, '');
        let apks = JSON.parse(localStorage.getItem(STORAGE_APK_KEY) || 'null') || [
            { id: 100, name: 'APK Test (Poche Vide)', slug: 'apk-test', fileName: 'apk-test.apk', version: 'v1.0.0', sizeFormatted: '', sizeBytes: null, points: '0 pts', plan: 'Test', desc: 'Test de poche vide.' }
        ];

        function showToast(msg, type = 'success') {
            const box = document.getElementById('toast-container');
            const el = document.createElement('div');
            el.className = 'pointer-events-auto px-4 py-3 rounded-xl border text-xs font-bold backdrop-blur-md ' +
                (type === 'success' ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200' : 'bg-neon-500/20 border-neon-400/50 text-neon-200');
            el.textContent = msg;
            box.appendChild(el);
            setTimeout(() => el.remove(), 4000);
        }

        function showTab(tab) {
            document.getElementById('view-portail').classList.toggle('hidden', tab === 'tap');
            document.getElementById('view-tap').classList.toggle('hidden', tab !== 'tap');
            updateServerBadge();
            renderApks();
        }

        function updateServerBadge() {
            document.getElementById('server-url-badge').textContent = serverBaseUrl;
        }

        function openModal(id) {
            const el = document.getElementById(id);
            el.classList.remove('hidden');
            el.classList.add('flex');
        }

        function closeModal(id) {
            const el = document.getElementById(id);
            el.classList.add('hidden');
            el.classList.remove('flex');
        }

        function openServerModal() {
            document.getElementById('server-url-input').value = serverBaseUrl;
            openModal('server-modal');
        }

        function saveServerUrl(e) {
            e.preventDefault();
            serverBaseUrl = document.getElementById('server-url-input').value.trim().replace(/\\/+$/, '');
            localStorage.setItem(STORAGE_SERVER_KEY, serverBaseUrl);
            updateServerBadge();
            renderApks();
            closeModal('server-modal');
            showToast('Serveur mis à jour.');
        }

        function openApkModal() {
            document.getElementById('apk-form').reset();
            document.getElementById('apk-size-bytes').value = '';
            openModal('apk-modal');
        }

        async function loadApkInfoFromServer() {
            const slug = document.getElementById('apk-slug').value.trim();
            if (!slug) return showToast('Entrez un slug.', 'info');
            try {
                const res = await fetch(\`\${serverBaseUrl}/api/apks/\${encodeURIComponent(slug)}/info\`);
                const data = await res.json();
                if (!res.ok) return showToast(data.message || 'Poche introuvable', 'info');
                if (data.name) document.getElementById('apk-name').value = data.name;
                if (data.fileName) document.getElementById('apk-file').value = data.fileName;
                if (data.version) document.getElementById('apk-version').value = data.version;
                if (data.sizeFormatted) document.getElementById('apk-size').value = data.sizeFormatted;
                if (typeof data.sizeBytes === 'number') document.getElementById('apk-size-bytes').value = String(data.sizeBytes);
                if (data.plan) document.getElementById('apk-plan').value = data.plan;
                if (data.points) document.getElementById('apk-points').value = data.points;
                if (data.desc) document.getElementById('apk-desc').value = data.desc;
                showToast(data.hasFile ? \`Poche synchronisée (\${data.sizeFormatted || 'APK prêt'})\` : 'Poche synchronisée (APK absent)');
            } catch {
                showToast('Serveur injoignable', 'info');
            }
        }

        function saveApk(e) {
            e.preventDefault();
            const slug = document.getElementById('apk-slug').value.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
            const rawBytes = document.getElementById('apk-size-bytes').value;
            apks.push({
                id: Date.now(),
                name: document.getElementById('apk-name').value.trim(),
                slug,
                fileName: document.getElementById('apk-file').value.trim() || \`\${slug}.apk\`,
                version: document.getElementById('apk-version').value.trim(),
                sizeFormatted: document.getElementById('apk-size').value.trim(),
                sizeBytes: rawBytes ? Number(rawBytes) : null,
                plan: document.getElementById('apk-plan').value.trim(),
                points: document.getElementById('apk-points').value.trim(),
                desc: document.getElementById('apk-desc').value.trim()
            });
            localStorage.setItem(STORAGE_APK_KEY, JSON.stringify(apks));
            closeModal('apk-modal');
            renderApks();
            showToast('APK ajouté.');
        }

        // Flux en 2 temps : vérification des coordonnées côté serveur puis téléchargement
        async function requestApkFromServer(e, apkId) {
            e.preventDefault();
            const apk = apks.find(a => a.id === apkId);
            if (!apk) return;

            showToast(\`Vérification de la poche \${apk.slug}...\`, 'info');
            try {
                // 1. Vérifier les coordonnées (nom du fichier, poids, version)
                const verifyRes = await fetch(\`\${serverBaseUrl}/api/apk/\${encodeURIComponent(apk.slug)}/verify\`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        fileName: apk.fileName || undefined,
                        version: apk.version || undefined,
                        sizeBytes: apk.sizeBytes !== null && apk.sizeBytes !== undefined ? apk.sizeBytes : undefined
                    })
                });

                const verifyData = await verifyRes.json();
                if (!verifyRes.ok || !verifyData.ok) {
                    const detail = verifyData.mismatches ? \` (\${verifyData.mismatches.join(', ')})\` : '';
                    showToast((verifyData.error || 'Vérification échouée') + detail, 'info');
                    return;
                }

                // 2. Télécharger le fichier validé par le serveur
                const downloadUrl = verifyData.downloadUrl.startsWith('http')
                    ? verifyData.downloadUrl
                    : \`\${serverBaseUrl}\${verifyData.downloadUrl}\`;

                const res = await fetch(downloadUrl);
                const contentType = res.headers.get('content-type') || '';

                if (contentType.includes('application/json')) {
                    const data = await res.json();
                    showToast(data.message || data.error || 'Fichier introuvable', 'info');
                    return;
                }

                if (!res.ok) {
                    showToast(\`Erreur serveur (\${res.status})\`, 'info');
                    return;
                }

                const blob = await res.blob();
                const objectUrl = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = objectUrl;
                link.download = verifyData.fileName || apk.fileName || \`\${apk.slug}.apk\`;
                document.body.appendChild(link);
                link.click();
                link.remove();
                URL.revokeObjectURL(objectUrl);
                showToast(\`Téléchargement lancé : \${apk.name} (\${verifyData.sizeFormatted || ''})\`);
            } catch {
                showToast('Impossible de joindre le serveur Render.', 'info');
            }
        }

        function renderApks() {
            const list = document.getElementById('tap-apk-list');
            list.innerHTML = apks.map(apk => \`
                <article class="glass-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <h3 class="text-xl font-bold text-white">\${apk.name} <span class="text-xs text-neon-300 font-mono">(\${apk.slug})</span></h3>
                        <p class="text-xs text-neon-300/80 font-mono mt-1">
                            \${apk.fileName || apk.slug + '.apk'} • \${apk.version || 'v?'} • \${apk.sizeFormatted || 'Poids auto'}
                        </p>
                        <p class="text-sm text-slate-400 mt-1">\${apk.desc || ''}</p>
                    </div>
                    <button type="button" onclick="requestApkFromServer(event, \${apk.id})" class="px-5 py-2.5 rounded-xl btn-electric text-abyss-950 font-extrabold text-xs shrink-0">
                        <i class="fa-solid fa-download"></i> Télécharger
                    </button>
                </article>
            \`).join('');
        }

        document.addEventListener('DOMContentLoaded', () => {
            updateServerBadge();
            renderApks();
        });
    </script>
</body>
</html>
`;

// 1. Page principale du portail T.création
app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(PORTAL_HTML);
});

// 2. Statut API
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    mode: 'single-file',
    service: 'T.création Serveur Mono-Fichier',
    message: 'Portail HTML, API de vérification et poches APK réunis dans server.js.'
  });
});

// 2b. Liste des poches présentes sur le serveur (vérification Render)
app.get('/api/apks', (req, res) => {
  const pockets = [];

  if (fs.existsSync(APKS_DIR)) {
    for (const entry of fs.readdirSync(APKS_DIR)) {
      const folder = path.join(APKS_DIR, entry);
      if (!fs.statSync(folder).isDirectory()) continue;
      const pocket = inspectPocket(entry);
      pockets.push({
        slug: entry,
        hasFile: pocket.hasFile,
        fileName: pocket.fileName,
        version: pocket.version,
        sizeBytes: pocket.sizeBytes,
        sizeFormatted: pocket.sizeFormatted
      });
    }
  }

  res.json({ pockets });
});

// 3. Coordonnées d'une poche APK (bouton Sync)
app.get('/api/apks/:slug/info', (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  if (!slug) {
    return res.status(400).json({ error: 'Slug invalide' });
  }

  const pocket = inspectPocket(slug);
  if (!pocket.exists) {
    return res.status(404).json({
      error: 'Poche introuvable',
      message: `Aucune poche "${slug}" n'existe sur le serveur.`
    });
  }

  return res.json({
    ...(pocket.meta || {}),
    slug,
    fileName: pocket.fileName,
    version: pocket.version,
    sizeBytes: pocket.sizeBytes,
    sizeFormatted: pocket.sizeFormatted,
    endpoint: `/api/apk/${slug}/download`,
    hasFile: pocket.hasFile
  });
});

// 3b. Vérification des coordonnées avant téléchargement
app.post('/api/apk/:slug/verify', (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  if (!slug) {
    return res.status(400).json({ ok: false, error: 'Slug invalide' });
  }

  const pocket = inspectPocket(slug);
  if (!pocket.exists) {
    return res.status(404).json({ ok: false, error: 'Poche introuvable' });
  }
  if (!pocket.hasFile) {
    return res.status(404).json({ ok: false, error: 'Fichier APK absent de la poche' });
  }

  const { fileName, sizeBytes, version } = req.body || {};
  const check = verifyPocketCoordinates(pocket, { fileName, sizeBytes, version });

  if (!check.valid) {
    return res.status(409).json({
      ok: false,
      error: 'Coordonnées non conformes',
      mismatches: check.mismatches,
      expected: {
        fileName: pocket.fileName,
        sizeBytes: pocket.sizeBytes,
        sizeFormatted: pocket.sizeFormatted,
        version: pocket.version
      }
    });
  }

  return res.json({
    ok: true,
    slug,
    fileName: pocket.fileName,
    sizeBytes: pocket.sizeBytes,
    sizeFormatted: pocket.sizeFormatted,
    version: pocket.version,
    downloadUrl: `/api/apk/${slug}/download?version=${encodeURIComponent(pocket.version || '')}&fileName=${encodeURIComponent(pocket.fileName || '')}`
  });
});

// 4. Téléchargement : vérifie la poche et les coordonnées, puis renvoie le fichier APK
app.get('/api/apk/:slug/download', (req, res) => {
  const slug = sanitizeSlug(req.params.slug);
  if (!slug) {
    return res.status(400).json({ error: 'Slug invalide' });
  }

  const { version, plan, points, fileName, sizeBytes } = req.query;
  const pocket = inspectPocket(slug);

  if (!pocket.exists) {
    return res.status(404).json({
      error: 'Poche introuvable',
      message: `La poche "${slug}" n'existe pas sur le serveur.`
    });
  }

  if (!pocket.hasFile || !pocket.apkInfo) {
    return res.status(404).json({
      error: 'Fichier introuvable',
      pocket: slug,
      pocketName: pocket.meta?.name || slug,
      coords: { version: version || null, plan: plan || null, points: points || null },
      message: `Le fichier APK est introuvable dans la poche "${slug}".`
    });
  }

  const check = verifyPocketCoordinates(pocket, { fileName, sizeBytes, version });
  if (!check.valid) {
    return res.status(409).json({
      error: 'Coordonnées non conformes',
      mismatches: check.mismatches,
      message: 'Les coordonnées demandées ne correspondent pas au fichier de la poche.'
    });
  }

  res.setHeader('Content-Type', APK_MIME);
  res.setHeader('X-Apk-Size-Bytes', String(pocket.sizeBytes));
  res.setHeader('X-Apk-Version', String(pocket.version || ''));
  return res.download(pocket.apkInfo.filePath, pocket.apkInfo.downloadName, (err) => {
    if (err && !res.headersSent) {
      res.status(500).json({ error: "Erreur lors de l'envoi de l'APK" });
    }
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Serveur mono-fichier T.création actif sur le port ${PORT}`);
});
