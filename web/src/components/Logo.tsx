import { useId } from "react";

// Olive colourway of the Cription Router mark (same geometry as web/public/logo.svg).
// The light stripe is its own shape, so there's no light rim along the rounded edge.
export function Logo({ size = 22, className }: { size?: number; className?: string }) {
  const clip = useId();
  return (
    <svg viewBox="75 75 350 350" width={size} height={size} className={className} aria-hidden>
      <defs>
        <clipPath id={clip}>
          <path d="M155 75H345A80 80 0 0 1 425 155V345A80 80 0 0 1 345 425H155A80 80 0 0 1 75 345V155A80 80 0 0 1 155 75Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <path
          d="M0 141.469H220.024L362.688 284.133H500V334.133H363.608L217.11 500H150.41L318.04 310.195L199.314 191.469H0Z"
          fill="#ecebe4"
          stroke="#ecebe4"
          strokeWidth="6"
          strokeLinejoin="miter"
        />
        <path d="M0 0H500V284.133H362.688L220.024 141.469H0Z" fill="#30352c" />
        <path d="M0 191.469H199.314L318.04 310.195L150.41 500H0Z" fill="#dc6446" />
        <path d="M500 334.133H363.608L217.11 500H500Z" fill="#30352c" />
      </g>
    </svg>
  );
}
