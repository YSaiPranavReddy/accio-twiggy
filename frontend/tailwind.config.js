/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#fff6f1",
          100: "#ffeadf",
          200: "#ffd0b8",
          300: "#ffab82",
          400: "#ff7a42",
          500: "#ff5518",
          600: "#e6410b",
          700: "#bd3208",
        },
        ink: {
          900: "#171412",
          800: "#2b2522",
          700: "#423a35",
          600: "#5c524c",
          500: "#786d66",
          400: "#9b9089",
          300: "#c2b8b1",
        },
        cream: "#faf7f3",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
        display: ["Plus Jakarta Sans", "Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        soft: "0 2px 12px -2px rgba(23, 20, 18, 0.05), 0 1px 3px rgba(23, 20, 18, 0.03)",
        card: "0 8px 28px -6px rgba(23, 20, 18, 0.08), 0 2px 6px rgba(23, 20, 18, 0.04)",
        glow: "0 10px 30px -8px rgba(255, 85, 24, 0.38)",
      },
      keyframes: {
        fadeUp: {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        pulseHighlight: {
          "0%": { backgroundColor: "#ffeadf" },
          "100%": { backgroundColor: "transparent" },
        },
      },
      animation: {
        "fade-up": "fadeUp 0.28s cubic-bezier(0.22, 1, 0.36, 1) both",
        "pulse-highlight": "pulseHighlight 1.4s ease-out",
      },
    },
  },
  plugins: [],
};
