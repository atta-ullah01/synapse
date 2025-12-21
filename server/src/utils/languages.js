const LANGUAGE_CONFIG = {
  javascript: {
    id: 'javascript',
    label: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs'],
    defaultFileName: 'main.js',
    starterCode: "// Synapse workspace\nconsole.log('Hello from Synapse JS!');\n",
  },
  python: {
    id: 'python',
    label: 'Python',
    extensions: ['.py'],
    defaultFileName: 'main.py',
    starterCode: "# Synapse workspace\nprint('Hello from Synapse Python!')\n",
  },
  cpp: {
    id: 'cpp',
    label: 'C++',
    extensions: ['.cpp', '.cc', '.cxx', '.h', '.hpp'],
    defaultFileName: 'main.cpp',
    starterCode:
      '#include <iostream>\n\nint main() {\n    std::cout << "Hello from Synapse C++!" << std::endl;\n    return 0;\n}\n',
  },
  java: {
    id: 'java',
    label: 'Java',
    extensions: ['.java'],
    defaultFileName: 'Main.java',
    starterCode:
      'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Synapse Java!");\n    }\n}\n',
  },
};

const SUPPORTED_LANGUAGES = Object.keys(LANGUAGE_CONFIG);

function detectLanguageFromFilename(fileName) {
  const lower = String(fileName || '').trim().toLowerCase();
  for (const [lang, cfg] of Object.entries(LANGUAGE_CONFIG)) {
    if (cfg.extensions.some((ext) => lower.endsWith(ext))) {
      return lang;
    }
  }
  return 'javascript';
}

function isValidFileName(fileName) {
  if (typeof fileName !== 'string') return false;
  const trimmed = fileName.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(trimmed);
}

module.exports = {
  LANGUAGE_CONFIG,
  SUPPORTED_LANGUAGES,
  detectLanguageFromFilename,
  isValidFileName,
};
