/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Luxury Forest Green palette
        forest: {
          50: "#f2f6f3",
          100: "#e3ece6",
          200: "#c6d7cc",
          300: "#9ab7a5",
          400: "#6a917a",
          500: "#406e56",
          600: "#265541",
          700: "#1a4232",
          800: "#123125",
          900: "#0c241b",
          950: "#071610",
        },
        // Champagne Gold accents
        gold: {
          50: "#fcf9f2",
          100: "#f6efe0",
          200: "#ebdcc0",
          300: "#e0c896",
          400: "#d2b372",
          500: "#c19b53",
          600: "#9f7c3c",
          700: "#7d602d",
        },
        // Irony Silver / Platinum / Obsidian Neutrals
        silver: {
          50: "#f7f7f5",
          100: "#eff0ed",
          200: "#dcdfd9",
          300: "#c3c7c1",
          400: "#949a94",
          500: "#686f6a",
          600: "#4d544f",
          700: "#373d39",
          800: "#232825",
          900: "#151917",
        },
        // Legacy aliases so inner pages remain functional & harmonious until redesigned one-by-one
        brand: {
          50: "#f2f6f3",
          100: "#e3ece6",
          200: "#c6d7cc",
          300: "#9ab7a5",
          400: "#406e56",
          500: "#1a4232",
          600: "#123125",
          700: "#0c241b",
        },
        ink: {
          900: "#151917",
          800: "#232825",
          700: "#373d39",
          600: "#4d544f",
          500: "#686f6a",
          400: "#949a94",
          300: "#c3c7c1",
        },
        cream: "#f7f7f5",
      },
      fontFamily: {
        serif: ["Playfair Display", "Georgia", "serif"],
        display: ["Playfair Display", "Georgia", "serif"],
        sans: ["Plus Jakarta Sans", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        soft: "0 2px 14px -4px rgba(7, 22, 16, 0.08), 0 1px 3px rgba(7, 22, 16, 0.04)",
        card: "0 20px 50px -18px rgba(7, 22, 16, 0.35), 0 4px 12px rgba(7, 22, 16, 0.12)",
        glow: "0 12px 30px -10px rgba(193, 155, 83, 0.35)",
      },
      keyframes: {
        fadeUp: {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        pulseHighlight: {
          "0%": { backgroundColor: "#f6efe0" },
          "100%": { backgroundColor: "transparent" },
        },
      },
      animation: {
        "fade-up": "fadeUp 0.45s cubic-bezier(0.22, 1, 0.36, 1) both",
        "pulse-highlight": "pulseHighlight 1.4s ease-out",
      },
    },
  },
  plugins: [],
};
