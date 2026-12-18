// Configuration de la compilation (npm run dist). L'identifiant de l'application vient du fichier .env.
const { readFileSync } = require('fs')

// Lecture minimale de .env : lignes CLÉ=valeur, commentaires ignorés ; l'environnement l'emporte.
const env = {}
try {
  for (const line of readFileSync(`${__dirname}/.env`, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
} catch {
  /* pas de .env : valeurs par défaut */
}
const setting = (name, fallback) => process.env[name] || env[name] || fallback

module.exports = {
  appId: setting('JARVIS_APP_ID', 'com.example.jarvis'),
  productName: 'Jarvis',
  directories: { output: 'release', buildResources: 'build' },
  // L'icône sert aussi de fenêtre sous Linux.
  files: ['out/**', 'package.json', 'build/icon.png'],
  asar: true,
  // node-pty est un module natif : il doit être hors de l'archive asar pour pouvoir être chargé.
  asarUnpack: ['node_modules/node-pty/**'],
  npmRebuild: true,
  mac: {
    category: 'public.app-category.developer-tools',
    icon: 'build/icon.icns',
    // Sans cette clé, macOS refuse le micro sans demander : nécessaire pour la dictée /voice de Claude Code.
    extendInfo: { NSMicrophoneUsageDescription: 'Jarvis utilise le micro pour la dictée de Claude Code.' },
    target: [{ target: 'dir', arch: 'arm64' }],
    // Pas de certificat Apple Developer : signature ad hoc (suffisante pour un usage local).
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false
  },
  // Linux : une AppImage (un seul fichier exécutable), pour l'architecture de la machine qui compile.
  linux: {
    target: ['AppImage'],
    icon: 'build/icon.png',
    category: 'Development',
    executableName: 'jarvis',
    artifactName: 'Jarvis-${arch}.AppImage',
    synopsis: 'Discussions Claude Code en parallèle',
    desktop: { entry: { StartupWMClass: 'Jarvis' } }
  }
}
