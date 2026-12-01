import sys
INK="#1C1A17"; PAPER="#F3EEE4"; SEAL="#BF3A27"
def loop_path(cx, cy, w, h, g, r):
    # one continuous squared figure-eight through the centre
    p=[f"M{cx} {cy}",
       f"L{cx+g} {cy-h}", f"L{cx+w-r} {cy-h}", f"Q{cx+w} {cy-h} {cx+w} {cy-h+r}",
       f"L{cx+w} {cy+h-r}", f"Q{cx+w} {cy+h} {cx+w-r} {cy+h}", f"L{cx+g} {cy+h}",
       f"L{cx-g} {cy-h}", f"L{cx-w+r} {cy-h}", f"Q{cx-w} {cy-h} {cx-w} {cy-h+r}",
       f"L{cx-w} {cy+h-r}", f"Q{cx-w} {cy+h} {cx-w+r} {cy+h}", f"L{cx-g} {cy+h}", "Z"]
    return " ".join(p)
def seal(size=512, texture=False):
    s=size; c=s/2
    tex = ''
    if texture:
        tex = '''<filter id="worn" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="11" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="7" xChannelSelector="R" yChannelSelector="G" result="d"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.22" numOctaves="2" seed="3" result="m"/>
      <feColorMatrix in="m" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -22 16.6" result="holes"/>
      <feComposite in="d" in2="holes" operator="in"/>
    </filter>'''
    f = ' filter="url(#worn)"' if texture else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" width="{s}" height="{s}">
  <defs>{tex}</defs>
  <g{f}>
    <rect x="8" y="8" width="{s-16}" height="{s-16}" rx="22" fill="{SEAL}"/>
    <rect x="44" y="44" width="{s-88}" height="{s-88}" rx="6" fill="none" stroke="{PAPER}" stroke-width="10"/>
    <path d="{loop_path(c, c, 150, 86, 50, 52)}" fill="none" stroke="{PAPER}" stroke-width="38" stroke-linejoin="round" stroke-linecap="round"/>
  </g>
</svg>'''
open("mark.svg","w").write(seal())
open("mark-worn.svg","w").write(seal(texture=True))
