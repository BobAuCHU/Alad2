/** Logo Alad'2 : un galet lumineux qui veille. */
export default function Logo({ taille = 34 }: { taille?: number }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 64 64" aria-hidden="true" className="logo">
      <defs>
        <radialGradient id="logo-lueur" cx="50%" cy="42%" r="55%">
          <stop offset="0" stopColor="#fff6dc" />
          <stop offset="0.45" stopColor="#ffc56b" />
          <stop offset="1" stopColor="#ff9f43" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill="#10324a" />
      <ellipse cx="32" cy="35" rx="21" ry="17" fill="#173f5c" />
      <ellipse cx="32" cy="33" rx="15" ry="12" fill="url(#logo-lueur)" />
      <path d="M22 47q10 5 20 0" stroke="#5fd0c5" strokeWidth="3" fill="none" strokeLinecap="round" />
    </svg>
  );
}
