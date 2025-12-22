export const LANGUAGES = {
  javascript: {
    id: 'javascript',
    monaco: 'javascript',
    label: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs'],
    starterCode: "// New JavaScript file\nconsole.log('Hello from Synapse');\n",
  },
  python: {
    id: 'python',
    monaco: 'python',
    label: 'Python',
    extensions: ['.py'],
    starterCode: "# New Python file\nprint('Hello from Synapse')\n",
  },
  cpp: {
    id: 'cpp',
    monaco: 'cpp',
    label: 'C++',
    extensions: ['.cpp', '.cc', '.cxx', '.h', '.hpp'],
    starterCode:
      '#include <iostream>\n\nint main() {\n    std::cout << "Hello from Synapse" << std::endl;\n    return 0;\n}\n',
  },
  java: {
    id: 'java',
    monaco: 'java',
    label: 'Java',
    extensions: ['.java'],
    starterCode:
      'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Synapse");\n    }\n}\n',
  },
}

export function detectLanguageFromFile(fileName) {
  const lower = String(fileName || '').trim().toLowerCase()
  for (const cfg of Object.values(LANGUAGES)) {
    if (cfg.extensions.some((ext) => lower.endsWith(ext))) {
      return cfg
    }
  }
  return LANGUAGES.javascript
}
