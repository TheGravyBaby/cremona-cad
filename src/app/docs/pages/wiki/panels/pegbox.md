---
id: pegbox
title: Pegbox
kind: panel
panel: pegbox

image: wiki/scroll.svg
---
This panel allows you to design the full side profile of the scroll pegbox system. The system here is fairly straightforward: more smooth intersections between arcs and lines. One minor complexity comes from the duck tail.

### The Duck Tail
The duck tail is a semicircular area where the neck transitions to the scroll. On many late 17th and early 18th century violins, the tip of the duck tail is flush with the nut. On cellos and large instruments, it is common for the duck tail to "hang" below the nut. On these large instruments, it is also common for the nape to "point" down, a feature you can adjust with B5's angle. 

## Fields
**Back**

| Field | Description |
|---|---|
| B3 Length | The straight run down the back of the pegbox, after B2. |
| B4 Radius | The arc that turns the back in toward the neck at the bottom of B3, ending at the duck tail. |
| Hang | How far the duck tail drops below the lower edge of the nut. B4's end is solved from it. |
| B5 Angle | The line from the duck tail to the nape, in degrees off square, rising toward the neck's back. |
| B6 Radius | The nape: the arc that joins B5 to the neck's back. |

**Front**

| Field | Description |
|---|---|
| F0 Length | The flat that runs up from the nut before the front begins to curve. |
| F1 Radius | The arc that turns the front of the pegbox up from F0. |
| Sweep | How far F1 turns, in degrees. |
| F2 Length | The straight run up the front of the pegbox after F1. |
| F3 Radius | The arc that curves the front back until it meets the spiral. |

**Neck**

| Field | Description |
|---|---|
| Thickness | The thickness of the neck at the nut, the same value as on the neck panel. |
| Nut Height | How far the nut stands proud of the neck's front. |
