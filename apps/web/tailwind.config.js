/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        tomato: {
          50: "#fef3f0",
          100: "#fde2dc",
          200: "#fcc8bc",
          300: "#f8a18e",
          400: "#f26c52",
          500: "#e64a2e",
          600: "#d4361d",
          700: "#b12814",
          800: "#912315",
          900: "#782117",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
    },
  },
  plugins: [],
};
