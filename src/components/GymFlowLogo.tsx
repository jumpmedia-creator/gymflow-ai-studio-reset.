interface GymFlowLogoProps {
  compact?: boolean;
}

export function GymFlowLogo({ compact = false }: GymFlowLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 24 : 26}
        height={compact ? 24 : 26}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="7"
          fill="#131618"
          stroke="#272C30"
          strokeWidth="1.25"
        />
        <path
          d="M8.5 14.25C8.5 11.0744 11.0744 8.5 14.25 8.5H19.5"
          stroke="#F5F7F6"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M19.5 13.75C19.5 16.9256 16.9256 19.5 13.75 19.5H8.5"
          stroke="#22C55E"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="14" cy="14" r="2" fill="#F5F7F6" />
      </svg>
      <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-[#F5F7F6]">
        GymFlow
      </span>
    </span>
  );
}
