import { useId } from "react";

/**
 * 제품 로고의 마크(원본은 저장소의 assets/logo/, 도형과 색은 바꾸지 않는다). 옆에 이름이 글자로 있는 자리에 쓰므로 장식으로 둔다.
 * 24px 보다 작으면 작은 크기 전용 마크를 쓴다. 안쪽 줄은 칠한 것이 아니라 mask 로 뚫은 것이라 어느 배경에서나 배경이 비친다.
 * 어두운 테마의 한 색은 styles.css 의 .logo-mark 가 정한다.
 */
export function LogoMark({ size }: { size: number }) {
  const id = useId();
  const fill = `${id}-fill`;
  const cut = `${id}-cut`;
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1="0" y1="-40" x2="40" y2="104">
          <stop offset="0" stopColor="#FF9540" />
          <stop offset="0.55" stopColor="#E2600E" />
          <stop offset="1" stopColor="#B04305" />
        </linearGradient>
        <mask id={cut} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          {size < 24 ? (
            <>
              <circle cx="14" cy="14" r="7" fill="none" stroke="#fff" strokeWidth="6" />
              <path d="M19 19l6 6" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
              <rect x="20" y="20" width="38" height="38" rx="7" fill="#fff" />
              <path d="M30 42h18" stroke="#000" strokeWidth="5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <circle cx="13" cy="13" r="7" fill="none" stroke="#fff" strokeWidth="5" />
              <path d="M18.5 18.5L23 23" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
              <rect x="22" y="22" width="34" height="36" rx="6" fill="#fff" />
              <circle cx="29" cy="29" r="2.5" fill="#000" />
              <path d="M30 39h19M30 47h12" stroke="#000" strokeWidth="3.5" strokeLinecap="round" />
            </>
          )}
        </mask>
      </defs>
      <rect width="64" height="64" fill={`url(#${fill})`} mask={`url(#${cut})`} />
    </svg>
  );
}
