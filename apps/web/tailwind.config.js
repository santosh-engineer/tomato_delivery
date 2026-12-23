/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        tomato: {
          50: "#FEF2F0",
          100: "#FDE2DC",
          200: "#FCC8BC",
          300: "#F8A18E",
          400: "#FF8A74",
          500: "#E64A2E",
          600: "#D4361D",
          700: "#B01B04",
          800: "#9A1A06",
          900: "#781506",
          950: "#2E1512",
        },
        espresso: "#111315",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(17, 19, 21, 0.04), 0 8px 24px rgba(17, 19, 21, 0.05)",
        "card-dark": "0 1px 2px rgba(0, 0, 0, 0.3), 0 8px 24px rgba(0, 0, 0, 0.35)",
      },
    },
  },
  plugins: [],
};
