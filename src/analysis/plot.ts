// The app's colours and type for Plotly, which can't read CSS variables.
const axis = { gridcolor: '#d9e1e6', linecolor: '#c5d0d7', zeroline: false, fixedrange: true };

export const PLOT = {
  ink: '#14212b',
  faded: '#5f6e79',
  pale: '#a9b8c2',
  page: '#eff3f5',
  config: { responsive: true, displayModeBar: false },
  style: { width: '100%', height: '280px' },
  layout: (x: object, y: object) => ({
    font: { family: "'Schibsted Grotesk Variable', system-ui, sans-serif", size: 13, color: '#5f6e79' },
    xaxis: { ...axis, ...x },
    yaxis: { ...axis, ...y },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 12, r: 6, b: 44, l: 62 },
    hovermode: 'closest',
    hoverlabel: { bgcolor: '#14212b', bordercolor: '#14212b', font: { color: '#ffffff', size: 13 } },
    bargap: 0.3,
  }),
};
