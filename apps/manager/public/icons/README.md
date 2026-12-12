# GetMed Manager app icons

Built from the supplied Manager artwork. Replace them at these exact names
and sizes and nothing else needs to change:

| file | what it is for |
| --- | --- |
| `icon-192.png` | the manifest's `any` icon, and the image on a notification |
| `icon-512.png` | the manifest's `any` icon at install size |
| `icon-maskable-512.png` | the manifest's `maskable` icon, inset to 70% on white |
| `apple-touch-icon.png` | 180×180, what iOS puts on the Home Screen |

The source carried a drawn rounded card and a drop shadow; both were
flattened away, because the OS supplies the shape and a rounded card inside
a rounded icon reads as a card within a card. The grey was removed by
testing for neutrality rather than nearness to white: the shadow is further
from white than the light-teal artwork is, so a distance test takes the
artwork with it.

The maskable one must stay a separate, inset file: Android crops an
installed icon to the launcher's own shape, and a full-bleed wordmark loses
its ends.
