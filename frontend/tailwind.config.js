/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#fff5f0",
          100: "#ffe8dc",
          200: "#ffccb3",
          400: "#ff7e47",
          500: "#ff5a1f",
          600: "#e6460f",
          700: "#bf350a",
        },
        ink: {
          900: "#1a1715",
          700: "#3d3632",
          500: "#736862",
          300: "#b8aea8",
        },
        cream: "#fbf8f5",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
      },
    },
  },
  plugins: [],
};
