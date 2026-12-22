import { useState } from 'react';

interface MemberAvatarProps {
  src: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-20 h-20 text-xl',
};

export function MemberAvatar({
  src,
  name,
  size = 'md',
  className = '',
}: MemberAvatarProps) {
  const [failed, setFailed] = useState(false);

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  if (failed || !src) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center rounded-full bg-[#1C2124] border border-[#2C3236] font-display font-semibold text-[#E8ECEA] shrink-0 ${SIZE_MAP[size]} ${className}`}
      >
        {initials || 'GF'}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} profile photo`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`rounded-full object-cover object-top border border-[#2C3236] bg-[#16191C] shrink-0 ${SIZE_MAP[size]} ${className}`}
    />
  );
}
