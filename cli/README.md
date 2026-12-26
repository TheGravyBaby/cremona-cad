# CremonaCad at the command line

`cremona` lets you work on an instrument by typing commands instead of using the app. You can open a design, change its measurements, compare versions and write files for the workshop. The designs are the same files the app saves, so you can move between the two at any time.

Every length is in millimetres and every angle in degrees.

## Setting up

From the root of the repository, run these once:

```
npm install
npm link
```

You can now type `cremona` in any folder. On its own it shows a few commands to start with. `cremona help` lists every command, and `cremona help set` explains one of them.

## A first session

Open a design you saved from the app:

```
cremona open betts.json
```

This makes a copy to work on, called a **workspace**. Your own file is never changed. The reply lists each stage of the instrument and whether it draws. A stage missing from the file starts at the app's default values, and the reply names it.

If you don't have a file, start from the default violin with `cremona new myViolin`.

Next, take a snapshot, so you have a version to come back to:

```
cremona snapshot base
```

Now make a change. This raises the top's arch to 13 mm:

```
cremona set arching.top.long.height=13
```

```
workspace betts on base, changed since
  arching.top.long.height  12 → 13
```

The first line says where you are: in the workspace `betts`, on the snapshot `base`, with changes made since. The second shows the old value and the new one.

If you don't like the change, take it back:

```
cremona undo
```

If you do, save it as a file and open it in the app:

```
cremona save betts-arch13.json
```

There is no need to save between commands. The workspace keeps your changes, even if you close the terminal.

## Finding a measurement

Every measurement has a name made of words joined by dots. `get` shows the value, everything inside a group, or the whole instrument:

```
cremona get bouts.UBW
cremona get bouts
cremona get
```

You can also start a name with the panel's, as `inspect` lists them, so `mainBouts.UBW` is the same as `bouts.UBW`.

Here are some to start with:

| Name | What it is |
|---|---|
| `body.height` | The height of the body. |
| `body.width` | The width of the body, at the lower bout. |
| `bouts.UBW` | The width of the upper bout. |
| `bouts.CBW` | The width of the centre bout. |
| `corners.U3R` | The U3 corner radius. |
| `arching.top.long.height` | The height of the top's arch. Use `back` for the back. |
| `arching.ribHeightUpper` | The rib height at the upper block. |
| `neck.length` | The length of the neck. |
| `bassBar.width` | The width of the bass bar. |
| `wood.top` | The wood of the top, such as `spruce`. |
| `bassBar.xOffset` | How far the middle of the bass bar stands from the centre joint. Negative is the bass side. |

To find others, type `cremona get` alone, then `get` a group it lists, such as `corners` or `neck`.

To learn what a measurement means, ask for help with it. The reply gives its unit and where it is measured from:

```
cremona help bassBar.xOffset
```

`cremona help bassBar` explains everything in the group.

Some names have a number in brackets. Put quotes around these:

```
cremona get 'arching.top.long.points[0]'
```

## Seeing where things are

`inspect` lists every stage, then the arches, the weights and where the parts on the top stand:

```
cremona inspect
```

Positions are measured across from the centre joint (x) and up the body from its lower end (y). The bass side is negative. In JSON they are under `readouts.positions`:

| Name | What it is |
|---|---|
| `bridge` | The height of the bridge line, `y`, and the outer edges of its two feet, `bassEdge` and `trebleEdge`. |
| `soundPost` | The centre of the sound post, and its diameter. |
| `bassBar.lowerEnd`, `bassBar.upperEnd` | The middle of the bar at each end. |
| `bassBar.atBridge` | The two sides of the bar where it crosses the bridge line. |
| `bassBar.fHoleClearance` | The least wood between the bar and each f-hole. Below zero, the bar runs into the hole. |

A part that can't be drawn is `null`. The design doesn't hold how far in each foot of the bridge reaches, so if you need the middle of a foot, choose a length for it and say what you chose. The bridge line can be a tenth of a millimetre off the body's height less the stop, because the ribs' taper tilts the top.

## Changing the design

`set` takes one change or several. Changes made together are undone together:

```
cremona set bouts.UBW=164 bouts.CBW=107
```

Give the new value itself. To add 2 mm to a width of 162, write 164.

### When something can't be drawn

Some values don't work. The change is still made, and the reply tells you what is wrong:

```
cremona set corners.U3R=2
```

```
  corners.U3R  25 → 2
  raised corners  Upper corner: the U3 corner radius is too small. Make it at least 7.1 mm.
  raised mould  Mould: draw the bouts and corners first.
  raised plateContour  Plate contour: draw the bouts and corners first.
```

Start with the first message. The later stages are built on the earlier ones, so fixing the first will often clear the rest. You can also `undo`.

`cremona status` shows any problems that are left.

## Graduating the plates

`graduate` changes the thickness of the `top` or the `back`. It works on all of the readings at once:

| Command | What it does |
|---|---|
| `cremona graduate top layout zones` | Replaces the readings with the app's zones. |
| `cremona graduate top layout grid 30` | Replaces the readings with a grid, 30 mm apart. |
| `cremona graduate top scale 0.95` | Makes every reading 5% thinner. |
| `cremona graduate top offset -0.2` | Makes every reading 0.2 mm thinner. |
| `cremona graduate top zone Island=3.4` | Sets one zone. The zones must be laid out first. |

A layout needs a plate that can be drawn. If something is broken, the command stops and leaves your readings alone.

You can put several steps on one line, and they run in order:

```
cremona graduate back layout zones scale 1.05
```

## Comparing versions

Take a snapshot of each version you want to keep. Say you have one called `base` and another called `arch13`:

| Command | What it does |
|---|---|
| `cremona snapshots` | Lists your snapshots. |
| `cremona diff base arch13` | Shows every value that differs between the two. |
| `cremona checkout base` | Goes back to `base`. |
| `cremona checkout original` | Goes back to the design as you opened it. |

`checkout` replaces what you are working on. Take a snapshot first if you want to keep it. If you forget, `undo` brings it back.

## Writing files

**Drawings.** This writes the top, the back and the inner contour as SVG files at full size:

```
cremona export contours
```

For just one, use `topPlate`, `backPlate` or `innerContour`.

**Meshes.** This writes the top as a file for CalculiX, a separate program that works out how a part vibrates:

```
cremona mesh top
```

The parts are `top`, `back`, `garland` (the ribs, linings and blocks), `neck` and `instrument`. This writes the file and stops there. To have CalculiX run for you, use `modes`.

Files go in the folder you are in, and the reply says where each one went. To choose another folder, add `--output`:

```
cremona export contours --output ~/Desktop/betts
```

The workspace remembers that folder, so the next `export`, `mesh` or `modes` writes there too, until you give another. `cremona status` shows it.

To name the files yourself, add `--name`. This writes `arch13.inp` and `arch13.json`:

```
cremona mesh top --name arch13
```

A file that already exists is never replaced unless you add `--force`.

## Trying a change

`--with` makes a change for one command and leaves your design alone. It works with `inspect`, `mesh`, `modes` and `export`:

```
cremona inspect --with bassBar.xOffset=-14
cremona export topPlate --with bouts.UBW=164 bouts.CBW=107 --name wide
```

Write the changes as you would for `set`. Each command starts from your design again, so changes don't add up from one to the next. To keep a change, use `set`.

If a change leaves something that can't be drawn, in any part of the design, no file is written and the reply says what is wrong. `inspect` still shows you the rest.

Give each version its own `--name`. The `.json` files from `mesh` and `modes` list the changes under `with`. The drawings don't, so the name is all that tells them apart.

## Finding how a part vibrates

`modes` finds the frequencies at which a part rings, and the shape it moves in at each. The parts are `top`, `back`, `garland` (the ribs, linings and blocks), `neck` (with its head and fingerboard) and `instrument` (all of them glued up, with the sound post). The part is on its own and held nowhere, as a plate is when you tap it. It needs [CalculiX](https://www.calculix.de) installed, so that `ccx` runs in your terminal.

```
cremona modes top --modes 20 --output research --name base
```

This finds 20 modes and writes `research/base.modes.json`. Without `--modes` it finds 12. The whole instrument takes a minute or so.

For the top and the back it also writes `research/base.modes.svg`, a picture of every mode like the ones sand makes on a Chladni plate. Red and blue move opposite ways, and grey stays still, which is where the sand would gather. The plate is seen from outside with the neck end up, and the top shows its bass bar. Each mode is coloured on its own scale, so compare the patterns, not how strong the colours are between modes. Red in one file may be blue in another, as a mode moves both ways.

The whole instrument gets a picture too, with three views of every mode: the front, the side and the back.

- **Colour.** Red moves toward the front as blue moves toward the back, in every view. Where the top and the back are the same colour, the body moves as one there. Where one is red and the other blue, the body swells or narrows between them.
- **Solid lines.** They show the instrument bent the way the mode moves it, far more than it really moves. The dashed lines are where it stands at rest. A neck that swings sideways shows here and not in the colour.
- **The side view.** The body is cut down the centre joint, so a plate that moves off the joint doesn't show in it.

To see what a change does, run `modes` again with the change, under another name:

```
cremona modes top --modes 20 --with bassBar.xOffset=-16 --name bar-out
```

Your design stays as it was. See [Trying a change](#trying-a-change).

### Comparing results

- **Keep the same `--step`.** It sets the size of the mesh, and a different mesh moves the frequencies by a few Hz, which can be more than your change does. To check a finding, repeat both runs at another step and see that the difference holds.
- **Match modes by shape, not by number.** A change can swap two modes over.
- **Trust differences more than the values themselves.** Those depend on the wood, and the presets aren't your billet.

### What the file holds

| Name | What it is |
|---|---|
| `modes` | Each mode's frequency, `hz`, and its `shape`: how each point moves. A shape lists its values in the order of `points`. |
| `rigid` | The six ways the part moves whole, without bending, written like `modes` with an `hz` of 0. They aren't counted in `--modes`. |
| `points` | Where the points are, in millimetres. |
| `parts` | For the neck and the instrument, how many of the points are on each of their parts, in order. |
| `options` | The part, the step, the number of modes, and whether the bass bar and the sound post were in. |
| `design` | The whole design, without its reference images. |
| `with` | The changes made with `--with`, if there were any. `design` already includes them. |
| `warnings` | Anything CalculiX warned about. |

What a point and its movement look like depends on the part:

| Part | Points | Movement |
|---|---|---|
| `top`, `back` | `[x, y]`, x across from the joint and y up the body, every 5 mm. | One number: how far it moves square to the plate. |
| `garland` | `[x, y, z]`, z up from the back. 240 stations round the ribs from the bottom of the joint, each with five heights from the back to the top. | Three numbers, along x, y and z. |
| `neck` | `[x, y, z]`, in the same frame. Every 5 mm on both sides of the neck and head, then 51 stations up the fingerboard, each at the bass edge, the middle and the treble edge. | Three numbers, along x, y and z. |
| `instrument` | `[x, y, z]`, in the same frame. The points of the `top`, the `back`, the ribs and the `neck`, one after another. The back is turned over onto the ribs, so its x is the other way round from the `back` on its own. | Three numbers, along x, y and z. |

The points are the same whatever the step. On the plates and the neck they change if the outline does, so match them by position if you compare two outlines. The garland's stations always line up in order.

Two shapes `a` and `b` are alike when `(a·b)² / ((a·a)(b·b))` is close to 1. Where a movement is three numbers, run them all together into one list first. A shape's sign means nothing: a mode moves both ways.

The shapes are scaled to the part's mass, in kg^-½, so they also give its response. Push at one point and listen at another, and the velocity for each newton at a frequency ω (in radians a second) is the sum over `rigid` and `modes` together of `iω · a · b / (ωₙ² − ω² + iω·ωₙ/Q)`, in metres a second. Here `a` and `b` are the mode's values at the two points, ωₙ is its own frequency and Q is the damping, which you choose. Don't leave out `rigid`: the part is held nowhere, so a push also moves it whole, and without those six the answer can be several times out. Ask for modes well above the highest frequency you care about, as those above it still count.

## Working on several instruments

Each design you open gets its own workspace. `cremona use` lists them, and `cremona use betts` switches to one.

To look at a file without making a workspace, add `-d`:

```
cremona inspect -d betts.json
```

## For scripts and agents

- **Output.** A terminal gets a table. Anything else gets JSON. Add `--json` or `--table` to choose.
- **Exit codes.** `0` means all is well. `1` means the command ran, but part of the design can't be drawn. `2` means the command didn't run.
- **Errors.** An error in JSON has an `error` code and a `message`. Check the code, as the wording may change.
- **Where you are.** Replies in a workspace carry `workspace`, `checkedOut` (the snapshot) and `changed`.
- **Several at once.** Give each agent its own workspace, and name it on every command with `-w`. Two commands can't use one workspace at the same time.
- **Another folder.** `--root` keeps the workspaces somewhere other than `cli-output`. `CREMONA_OUT` does the same for a whole session.
- **Meshes.** Each `.inp` file has a `.json` beside it with the position of every node, the options used and the version of the design it came from.
