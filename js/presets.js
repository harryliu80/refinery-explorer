// Typical refinery configurations.
// cols: units stacked per column as [process, capacity]; edges as [from, stream, to, share %].
// Capacities of units fed by liquid streams are replaced by the computed feed on load.
export const PRESETS = {
  hydroskimming: {
    cols: [
      [['desalter', 100000]],
      [['cdu', 100000]],
      [['nht', 22000], ['khds', 15000], ['dhds', 25000]],
      [['ref', 20000]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Kerosene', 'khds'], ['cdu', 'Distillate / AGO', 'dhds'],
      ['nht', 'HT heavy naph.', 'ref'],
      ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'khds'], ['ref', 'H2 (net gas)', 'dhds'],
    ],
  },
  cracking: {
    cols: [
      [['desalter', 100000]],
      [['cdu', 100000]],
      [['nht', 22000], ['dhds', 30000], ['vdu', 45000]],
      [['ref', 20000], ['isom', 8000], ['fcc', 32000]],
      [['alky', 7000], ['ghds', 20000]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Distillate / AGO', 'dhds'], ['cdu', 'Atm. residue', 'vdu'],
      ['nht', 'HT heavy naph.', 'ref'], ['nht', 'HT light naph.', 'isom'],
      ['vdu', 'Light VGO', 'fcc'], ['vdu', 'Heavy VGO', 'fcc'],
      ['fcc', 'C3/C4 olefins', 'alky'], ['fcc', 'LCO', 'dhds'], ['isom', 'Isobutane', 'alky'], ['fcc', 'FCC naphtha', 'ghds'],
      ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'dhds'], ['ref', 'H2 (net gas)', 'isom'], ['ref', 'H2 (net gas)', 'ghds'],
    ],
  },
  coking: {
    cols: [
      [['desalter', 200000]],
      [['cdu', 200000], ['h2', 0]],
      [['nht', 45000], ['dhds', 60000], ['vdu', 95000], ['coker', 40000]],
      [['ref', 40000], ['isom', 15000], ['fcc', 55000], ['hcu', 35000]],
      [['alky', 12000], ['ghds', 30000], ['amine', 0]],
      [['sru', 0]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Distillate / AGO', 'dhds'], ['cdu', 'Atm. residue', 'vdu'],
      ['vdu', 'Light VGO', 'fcc'], ['vdu', 'Heavy VGO', 'fcc', 30], ['vdu', 'Heavy VGO', 'hcu', 70],
      ['vdu', 'Vacuum residue', 'coker'],
      ['nht', 'HT heavy naph.', 'ref'], ['nht', 'HT light naph.', 'isom'],
      ['coker', 'Coker naphtha', 'nht'], ['coker', 'Coker distillate', 'dhds'], ['coker', 'Coker gas oil', 'fcc', 50], ['coker', 'Coker gas oil', 'hcu', 50],
      ['fcc', 'C3/C4 olefins', 'alky'], ['fcc', 'LCO', 'dhds'], ['fcc', 'Decant oil', 'coker'], ['fcc', 'FCC naphtha', 'ghds'],
      ['hcu', 'HC heavy naph.', 'ref'], ['hcu', 'HC light naph.', 'isom'],
      ['isom', 'Isobutane', 'alky'],
      ['h2', 'Makeup H2', 'hcu'], ['h2', 'Makeup H2', 'nht'], ['h2', 'Makeup H2', 'dhds'], ['h2', 'Makeup H2', 'isom'], ['h2', 'Makeup H2', 'ghds'],
      ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'dhds'],
      ['ref', 'H2 (net gas)', 'isom'], ['ref', 'H2 (net gas)', 'hcu'], ['ref', 'H2 (net gas)', 'ghds'],
      ['nht', 'Sour off-gas', 'amine'], ['dhds', 'Sour off-gas', 'amine'], ['ghds', 'Sour off-gas', 'amine'], ['amine', 'Acid gas', 'sru'],
    ],
  },
  // residue route without a coker: atmospheric residue, and the vacuum residue of
  // the part sent through the VDU, are desulfurized and then cracked in the FCC
  residue: {
    cols: [
      [['desalter', 200000]],
      [['cdu', 200000], ['h2', 0]],
      [['nht', 45000], ['khds', 25000], ['dhds', 55000], ['vdu', 35000]],
      [['ref', 30000], ['isom', 15000], ['ards', 75000]],
      [['fcc', 80000]],
      [['alky', 16000], ['ghds', 45000], ['amine', 0]],
      [['sru', 0]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Kerosene', 'khds'], ['cdu', 'Distillate / AGO', 'dhds'],
      ['cdu', 'Atm. residue', 'ards', 60], ['cdu', 'Atm. residue', 'vdu', 40],
      ['vdu', 'Light VGO', 'fcc'], ['vdu', 'Heavy VGO', 'ards'], ['vdu', 'Vacuum residue', 'ards'],
      ['ards', 'HT residue', 'fcc'], ['ards', 'ARDS naphtha', 'nht'], ['ards', 'ARDS diesel', 'dhds'],
      ['nht', 'HT heavy naph.', 'ref'], ['nht', 'HT light naph.', 'isom'],
      ['isom', 'Isobutane', 'alky'],
      ['fcc', 'C3/C4 olefins', 'alky'], ['fcc', 'LCO', 'dhds'], ['fcc', 'FCC naphtha', 'ghds'],
      ['h2', 'Makeup H2', 'ards'], ['h2', 'Makeup H2', 'nht'], ['h2', 'Makeup H2', 'dhds'], ['h2', 'Makeup H2', 'khds'],
      ['h2', 'Makeup H2', 'isom'], ['h2', 'Makeup H2', 'ghds'],
      ['ref', 'H2 (net gas)', 'ards'], ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'dhds'],
      ['ref', 'H2 (net gas)', 'khds'], ['ref', 'H2 (net gas)', 'isom'], ['ref', 'H2 (net gas)', 'ghds'],
      ['ards', 'ARDS gas', 'amine'], ['ards', 'Sour off-gas', 'amine'], ['nht', 'Sour off-gas', 'amine'],
      ['dhds', 'Sour off-gas', 'amine'], ['ghds', 'Sour off-gas', 'amine'], ['khds', 'Sour off-gas', 'amine'],
      ['amine', 'Acid gas', 'sru'],
    ],
  },
};
