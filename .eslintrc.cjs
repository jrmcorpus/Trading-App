module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  plugins: ["@typescript-eslint", "react-hooks"],
  env: {
    browser: true,
    es2022: true,
    node: true,
  },
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module",
    ecmaFeatures: { jsx: true },
  },
  ignorePatterns: ["dist/", "node_modules/", "binance_bridge/node_modules/", "mt5_bridge/node_modules/", "src/components/TradingAssistant.tsx"],
  rules: {
    "no-undef": "error",
    "no-unreachable": "error",
    "no-constant-condition": "error",
    "no-dupe-keys": "error",
    "no-unreachable-loop": "error",
    "react-hooks/exhaustive-deps": "error",
  },
  overrides: [
    { files: ["src/App.tsx", "src/hooks/useSettingsPersistence.tsx"], rules: { "react-hooks/exhaustive-deps": "off" } },
  ],
};