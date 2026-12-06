/** Primer returned by the anima_guide MCP tool and `raveanima guide` (alias `anima guide`). Keep it short: agents read it every session. */
export const GUIDE = `# RaveAnima for agents

RaveAnima is a 2D vector design and animation editor. Everything (UI, CLI, MCP) runs the same commands.

## Coordinates
- Artboard: doc.width x doc.height px, origin top-left, y grows down.
- transform.x / transform.y place the pivot, transform.originX/originY in local coords (default 0,0). rotation (degrees clockwise) and scaleX/scaleY (factors, 1 = 100%) apply about it.
- Local 0,0 is the centre of rect, ellipse, polygon, star, text and image; for a path, the origin of its point coordinates; for a group, the origin of its children's coordinates. node.setPivot {id, originX, originY} moves the pivot without moving the node.
- Colours are hex strings: "#FF3B2E" or "#FF3B2E80" (with alpha).

## Nodes
group (clip: bottom child masks the rest), rect (width, height, cornerRadius), ellipse (width, height),
polygon (radius, sides), star (radius, innerRadius, points),
path (points: [{x,y,inX,inY,outX,outY}], closed, subpaths: [{points, closed}] for holes, fillRule "evenodd"),
text (text with \n, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, align),
image (src data:/file/http, width, height).
Path handles are relative to their point. Common: name, opacity 0..1, visible, locked, fill, stroke,
blur (px), shadow {color, x, y, blur}. Shapes also have trimStart/trimEnd/trimOffset (0..1) for draw-on lines.
fill: "#hex" | {color:"#hex"} | null | {type:"linear",from:{x,y},to:{x,y},stops:[{offset,color}]} | {type:"radial",center,radius,stops}.
stroke: "#hex" | null | {color:"#hex" or paint (a fill value), width, join:"round", cap:"round"}.

## Animation
anim.new creates a timeline and makes it active. keyframe.set {nodeId, prop, time, value, ease}.
Props: transform.x/y/rotation/scaleX/scaleY/originX/originY, opacity, width, height, cornerRadius,
radius, innerRadius, fill.color, stroke.width, stroke.paint.color, blur, shadow.x/y/blur/color,
trimStart, trimEnd, trimOffset, fontSize, letterSpacing, points (path morph: same point count).
Fast motion: anim.preset {nodeId, preset, time} with fadeIn, popIn, slideInUp/Left/Right/Down, bounce,
pulse, heartbeat, float, wiggle, shake, spin, blink, draw (trim), fadeOut, popOut.
ease (curve to the NEXT key): linear, hold, easeIn, easeOut, easeInOut, backIn, backOut, backInOut, {"cubic":[x1,y1,x2,y2]}.
Values not keyed stay at the rest pose. node.update edits the rest pose.
A document plays only its active animation: add motion to it rather than a new clip.
anim.update {duration} keeps key times; add scaleKeys:true to slow down or speed up the motion.
A linear shot (anim.new loop "none") holds one-off poses; track.repeat {nodeId, prop} keeps a keyed cycle going to the end.
Camera: camera.setup puts the scene in a top-level "Camera" group pivoting at the artboard centre (repeat it after adding top-level nodes); pan and zoom key its transform.x/y and scaleX/scaleY.
Look: style.set {cadence: 1|2|3, tone: "color"|"mono"|"ink", boil: 0-50 drawing units, seed} sets how every render and export draws the scene (on twos, greyscale, black-and-white ink, wobbling hand-drawn lines) without changing it.

## Workflow
1. doc.new {width,height,background} (or doc_open)
2. command_batch with node.add steps (each returns {id}); ids are short: n1, n2...
3. anim.new, then keyframe.set steps
4. render_contact_sheet to see the motion, render_preview for one frame; fix and repeat
5. export: .anima (editable), .json (Lottie, one clip), .lottie (dotLottie, every clip and state machine), .svg, .png, .mp4, .webm, .gif

Editing: node.copy / node.paste (fragments with animation), node.align, node.distribute,
node.convertToPath, path.setPoint / insertPoint / deletePoint, import.svg {svg} or the doc_import tool.

Tips: render_contact_sheet with mode "keys" never misses short events. Use command_batch for many steps (one undo step, atomic). doc.inspect lists ids, bounds and paints.
Invalid params return a readable error naming the field; fix and retry.
`;
