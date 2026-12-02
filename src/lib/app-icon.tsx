/**
 * The app icon, drawn for ImageResponse: a screen in the page colour with a
 * violet frame and a rose "play" mark (the Korean and Chinese accents).
 * Used by the manifest icons and the Apple touch icon.
 */
export function AppIconArt({ size, maskable = false }: { size: number; maskable?: boolean }) {
  // Maskable icons keep their content inside the central 80% safe zone.
  const inset = Math.round(size * (maskable ? 0.2 : 0.14))
  const frame = size - inset * 2
  return (
    <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", background: "#0c1324" }}>
      <div style={{
        width: frame, height: Math.round(frame * 0.78), borderRadius: Math.round(frame * 0.16),
        border: `${Math.max(4, Math.round(size * 0.055))}px solid #a78bfa`, display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        <div style={{
          width: 0, height: 0,
          borderTop: `${Math.round(frame * 0.17)}px solid transparent`,
          borderBottom: `${Math.round(frame * 0.17)}px solid transparent`,
          borderLeft: `${Math.round(frame * 0.27)}px solid #fb7185`,
          marginLeft: Math.round(frame * 0.06),
        }} />
      </div>
    </div>
  )
}
