# Sky assets and inputs

- **stars.pack** is an adapted subset of [HYG Database 4.1](https://github.com/astronexus/HYG-Database/blob/main/hyg/README.md)
  by David Nash / Astronomy Nexus. It is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
  not the game's Apache license. Changes: selected non-solar sources of visual magnitude 6.2 or brighter (6,317);
  converted J2000 right ascension/declination to unit vectors, quantised magnitude and B–V, and indexed stars
  in overlapping cube-face bins. Rebuild with `node scripts/bake-stars.mjs hygdata_v41.csv`; the
  [upstream CSV](https://github.com/astronexus/HYG-Database/blob/main/hyg/CURRENT/hygdata_v41.csv) is unchanged.
- **moon-nasa.jpg** is the 2019 [CGI Moon Kit lunar color map](https://science.nasa.gov/svs/cgi-moon-kit/),
  NASA's Scientific Visualization Studio / Ernie Wright, from LRO/LROC (Arizona State University) and LOLA
  measurements. Unmodified image, used under the [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).
  No NASA affiliation or endorsement is implied.
- [Astronomy Engine](https://github.com/cosinekitty/astronomy) by Don Cross (MIT) supplies solar and lunar
  positions, Earth's equator of date, and lunar pole and spin. The 2024 March equinox and validation phases
  come from the [US Naval Observatory](https://aa.usno.navy.mil/data/). See also the
  [IAU constellation definition](https://www.iau.org/IAU/IAU/Astronomy-FAQs/Constellations.aspx?hkey=bb9dc841-0618-41b5-ac70-149741062141)
  and [ESA's reference galactic pole](https://gea.esac.esa.int/archive/documentation/GDR1/Data_processing/chap_cu3ast/sec_cu3ast_intro.html).
  Stars depict the patterns naturally; connecting lines would be a drawing convention, not a feature of the sky.

The sky shares the settlement's local solar clock and season preview. The orbital date is continuous from
the March 2024 equinox, with the game's 32-day year mapped to one tropical year and the same half-year shift
as the climate in the southern hemisphere. One real lunation therefore takes about 2.6 game days. The local
solar hour, not the accelerated orbital date's UTC time, governs daily rotation, so noon stays over the
settlement. For a given frame, the terrain, Sun, phase terminator and stars share one Earth-fixed coordinate
system. Lunar parallax is evaluated from the camera, stars are fixed J2000 positions transformed to the
equator of date, and the Sun and Moon have realistic apparent sizes. No eclipses, atmospheric refraction,
individual star proper motion or planetary points are simulated.
