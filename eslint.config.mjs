import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'node_modules/**/*',
      'assets/js/resume-charts.bundle.js',
      'assets/js/firebase-sync.bundle.js'
    ]
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
