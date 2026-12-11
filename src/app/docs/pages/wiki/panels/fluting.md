---
id: fluting
title: Fluting channel
kind: panel
panel: fluting

image: wiki/fluting.svg
---
This panel allows you to define the properties of the fluting channels. Once the contours for the top and back plates are cut, the maker begins the arching process by carving the fluting channel. This is a small channel which travels around the instrument, carved with a gouge. The arching will later be carved to smoothly meet this channel.

The C-Bout usually has a thinner fluting channel, hence the toggle. 

### Corners
The channel bypasses the corners, as it does at the bench, leaving a wedge of flat wood at each one. The fluting panel shades it lightly. The STL keeps it as cut: once the arching is done, take the corners down by hand to meet the channel.


## Fields
**Channel**

| Field | Description |
|---|---|
| Fluting Edge | The width of the flat left around the plate's edge before the channel begins, measured in from the outer edge. One value for both plates. |
| Upper Takeoff, Lower Takeoff |In most cases you will not need to alter these values. The fluting channel bypasses the corners by 'taking off' from the the edge, and smoothly joining the channel accross the corner. Sometimes, due to the shape of the corner in question, you may wish to take off a little close or a little farther from the corner. You can adjust the takeoff position using these values. |
| C Bout | The same at the C bout's end of that corner: how far back along the C bout the sweep lands. Raising either lengthens the sweep; set them by eye, as at the bench. |

**Top Plate** and **Back Plate**

| Field | Description |
|---|---|
| Width | The channel's width, from where the gouge enters the plate to where it comes back out. |
| Depth | The channel's depth at its trough. |
| C Bout Width | The width of a second, narrower channel through the center bout. |

## Notes
Creating a smooth fluting channel around the instrument is fairly straightforward in real life, as one just takes the gouge around the path of the plate, continuing the channel past the corners. However, to calculate a smooth path in CremonaCad was one of the trickier problems of the application, as the corners are a critical part of the geometry. The corners are bypassed with a biarc: two arcs that smoothly join the channels. Between any two vectors there is no single biarc but an endless family of them (Kurnosenko, "Biarcs and bilens", 2013). CremonaCad picks the biarc whose joint sits midway between the two fluting channels, leaving the bout and landing on the C bout at the takeoffs you set.  Anyhow, this is just a cool development note, might delete later :P. 
