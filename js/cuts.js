// Boiling-cut stream colors (validated light-surface palette, fixed mapping)
const CUTS = [
  { id: 'resid', label: 'Residue / fuel oil', color: '#ec4647',
    re: /residue|fuel oil|pitch|asphalt|slurry|decant oil|heavy oil|unconverted/i },
  { id: 'vgo', label: 'VGO / DAO', color: '#f47230',
    re: /vgo|vacuum gas oil|hcgo|deasphalted|dao\b/i },
  { id: 'kero', label: 'Kerosene / jet', color: '#00b894',
    re: /kerosene|jet/i },
  { id: 'dist', label: 'Diesel / gas oil', color: '#f2a600',
    re: /diesel|distillate|gas oil|lco|cycle oil/i },
  { id: 'naph', label: 'Naphtha / gasoline', color: '#008a17',
    re: /naphtha|gasoline|reformate|alkylate|isomerate|hydrocrackate|mtbe|etbe|tame/i },
  { id: 'lpg', label: 'LPG / C3–C4', color: '#6a4ce2',
    re: /lpg|propane|butane|butene|c3\/c4|isobutane|olefin|raffinate/i },
  { id: 'h2', label: 'Hydrogen', color: '#ee7fac',
    re: /hydrogen/i },
  { id: 'sol', label: 'Coke / sulfur', color: '#6b7a8d',
    re: /coke|sulfur|h2s|acid gas/i },
  { id: 'gas', label: 'Fuel gas', color: '#257de0',
    re: /gas|light ends|overhead/i }
];
const CUT_OTHER = { id: 'other', label: 'Other', color: '#9aa6b5' };

export function cutOf(name) {
  for (const c of CUTS) if (c.re.test(name)) return c;
  return CUT_OTHER;
}
