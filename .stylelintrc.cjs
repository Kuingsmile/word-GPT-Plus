module.exports = {
  extends: ['stylelint-config-standard', 'stylelint-config-recommended-vue'],
  ignoreFiles: ['**/node_modules/**', '**/dist/**', '**/coverage/**', 'docs/**', 'public/**', 'release/**'],
  rules: {
    'color-hex-length': 'long',
    'import-notation': 'string',
  },
}
