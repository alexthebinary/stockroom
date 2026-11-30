from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import sys
f=TTFont("pkg/package/files/montserrat-latin-800-normal.woff")
gs=f.getGlyphSet(); cmap=f.getBestCmap(); upm=f["head"].unitsPerEm
cap=f["OS/2"].sCapHeight
def word(text, x0, baseline, scale, track=0.0):
    """returns (path, right_x) for text at baseline (svg y down)"""
    d=[]; x=x0
    for i,ch in enumerate(text):
        g=cmap[ord(ch)]; gl=gs[g]
        pen=SVGPathPen(gs)
        tp=TransformPen(pen,(scale,0,0,-scale,x,baseline))
        gl.draw(tp); d.append(pen.getCommands())
        x+=gl.width*scale + (track if i<len(text)-1 else 0)
    return " ".join(d), x
def ink_bounds(text, scale):
    xmin=None; x=0; xmax=0
    for i,ch in enumerate(text):
        gl=gs[cmap[ord(ch)]]; bp=BoundsPen(gs); gl.draw(bp)
        if bp.bounds:
            if xmin is None: xmin=bp.bounds[0]*scale
            xmax=x+bp.bounds[2]*scale
        x+=gl.width*scale
    return xmin, xmax
def stacked(color="currentColor", dot=None):
    s=100/cap                      # cap height = 100 units
    T1=7; a0,a1=ink_bounds("PROFIT",s); a1+=5*T1; b0,b1=ink_bounds("DOCTOR",s)
    wA=a1-a0; wB=b1-b0
    track=(wA-wB)/5                # spread DOCTOR to PROFIT's ink width
    top=0; base1=100; rule_y=base1+14; rule_h=7; base2=rule_y+rule_h+14+100
    p1,_=word("PROFIT",-a0,base1,s,T1)
    p2,_=word("DOCTOR",-b0,base2,s,track)
    r=9.5; dot_cx=wA+5+r; dot_cy=base1-r
    W=dot_cx+r; H=base2
    dotfill=dot or color
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.1f} {H:.1f}" role="img" aria-label="Profit.Doctor"><g fill="{color}"><path d="{p1}"/><path d="{p2}"/><rect x="0" y="{rule_y}" width="{wA:.1f}" height="{rule_h}"/></g><circle cx="{dot_cx:.1f}" cy="{dot_cy:.1f}" r="{r}" fill="{dotfill}"/></svg>'
    return svg, W, H
def mark(bg="#111210", fg="#fafaf7", dot="#c6d55a", size=512, k=180):
    # rounded square, "P." over rule over "D"
    s=k/cap
    p0,p1x=ink_bounds("P",s); d0,d1x=ink_bounds("D",s)
    w=max(p1x-p0,d1x-d0)
    blockW=w+ 2*16+ 6
    cx=size/2; left=cx-blockW/2
    base1=size/2-20; rule_y=base1+k*0.1; rule_h=k*0.067; base2=rule_y+rule_h+k*0.1+k
    shift=(size-(base2-(base1-k)))/2-(base1-k)
    base1+=shift; rule_y+=shift; base2+=shift
    pp,_=word("P",left-p0,base1,s); dd,_=word("D",left-d0,base2,s)
    r=k*0.1; dcx=left+(p1x-p0)+k*0.05+r; dcy=base1-r
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}"><rect width="{size}" height="{size}" rx="{size*0.22:.0f}" fill="{bg}"/><g fill="{fg}"><path d="{pp}"/><path d="{dd}"/><rect x="{left:.1f}" y="{rule_y:.1f}" width="{w:.1f}" height="{rule_h}"/></g><circle cx="{dcx:.1f}" cy="{dcy:.1f}" r="{r}" fill="{dot}"/></svg>'
sv,W,H=stacked(); open("logo-stacked.svg","w").write(sv)
open("logo-stacked-ink.svg","w").write(stacked("#111210")[0])
open("mark.svg","w").write(mark())
open("mark-maskable.svg","w").write(mark(k=130).replace('rx="113"','rx="0"'))
print(f"stacked {W:.0f}x{H:.0f}")
