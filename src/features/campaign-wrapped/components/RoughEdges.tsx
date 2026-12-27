/** What makes the drawings on the cards look drawn by hand. */
export function RoughEdges() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <filter id="wrapped-rough" x="-20%" y="-40%" width="140%" height="200%">
        <feTurbulence type="fractalNoise" baseFrequency=".022" numOctaves="2" seed="4" />
        <feDisplacementMap in="SourceGraphic" scale="9" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
