# CremonaCad at the command line

`cremona` lets you work on an instrument by typing commands: read its measurements, change them, and find how it vibrates. It uses the same design files and the same geometry as the app.

This is a guide to get you going. `cremona help` lists every command, and `cremona help set` explains one.

## Setting up

From the root of the repository, once:

```
npm install
npm link
```

`modes` also needs [CalculiX](https://www.calculix.de), installed so that `ccx` runs in your terminal.

## A first session

```
cremona new myViolin betts
cremona get bouts
cremona set bouts.UBW=168
cremona undo
cremona save myViolin.json
```

`new` starts from one of the app's templates, here the Betts violin; `cremona new` alone lists them. To start from a design saved in the app, use `cremona open myDesign.json`. Either way you work on a copy, called a **workspace**, which keeps your changes between commands. Your own file is never touched.

## Measurements

Every measurement has a name, such as `bouts.UBW` or `arching.top.long.height`. `cremona get` shows them all, and `cremona help bouts.UBW` says what one means and where it is measured from.

Lengths are in millimetres and angles in degrees. Positions are given as x, across from the centre joint, and y, up the body from its lower end. The bass side is negative.

If a change leaves something that can't be drawn, it is still made, and the reply says what is wrong. Fix the first problem first, as later stages are built on earlier ones.

## Trying things out

Keep a version with `cremona snapshot base`, and go back to it with `cremona checkout base`.

To try a change without keeping it, add `--with`:

```
cremona inspect --with bassBar.xOffset=-14
```

`inspect` shows what draws, what the parts weigh and where they stand.

## Finding how a part vibrates

```
cremona modes top --name base
cremona modes top --with bassBar.xOffset=-14 --name bar-out
```

Each run writes the modes to a `.json` file and draws a picture of them. When you compare two runs:

- **Use the same `--step`.** A different mesh moves the frequencies too. To check a finding, repeat both runs at another step.
- **Match modes by shape, not by number.** A change can swap two over.
- **Trust the difference more than the values.** The wood is a preset, not your billet.

In the file, each mode has its frequency, `hz`, and a `shape`, which lists how each of the `points` moves. For a plate that is one number, square to the plate. For anything else it is three, along x, y and z. Shapes are scaled to the part's mass, in kg^-½. To work out a response from them, include the `rigid` modes as well, and choose your own damping.

In the `instrument`, the back is turned over onto the ribs, so its x runs the other way from the `back` on its own.

## For scripts and agents

- A terminal gets text to read. Anything else gets JSON.
- The exit code is `0` when all is well, `1` when part of the design can't be drawn, and `2` when the command didn't run.
- Give each agent its own workspace, and name it on every command with `-w`. Two commands can't use one workspace at once.
