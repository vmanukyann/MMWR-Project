const files = {
  fertility: 'fertility.csv',
  population: 'population.csv',
  births: 'births-deaths.csv',
  ages: 'age-groups.csv'
};

const sources = {
  fertility: 'fertility-rate-with-projections',
  population: 'population-with-un-projections',
  births: 'births-and-deaths-projected-to-2100',
  ages: 'population-by-age-group-with-projections'
};

const C = {
  green: '#228844',
  orange: '#dd8822',
  blue: '#2255aa',
  gray: '#666666'
};

const $ = id => document.getElementById(id);
const steps = [...document.querySelectorAll('.step')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const data = {}, errors = {};
let active = 'fertility';
let ageYear = 2025;

// reading the csv files

const numeric = n => n != null && String(n).trim() !== '' && Number.isFinite(Number(n));
const norm = s => String(s ?? '').toLowerCase().replace(/[–—−]/g, '-').replace(/_/g, ' ').trim();
const year = r => Number(r.Year);
const world = r => norm(r.Entity) === 'world' || r.Code === 'OWID_WRL';

const compact = n => d3.format('.3~s')(n).replace('G', 'B');

const nearest = (rows, y) => rows.reduce((a, b) =>
  Math.abs(b.year - y) < Math.abs(a.year - y) ? b : a
);

function metric(rows, match, label) {
  const columns = rows.columns.filter(h => !/^(Entity|Code|Year)$/i.test(h));
  let keys = columns.filter(h => match(norm(h)));

  if (!keys.length && columns.length === 1 &&
      ['fertility', 'population'].includes(label)) keys = columns;

  if (!keys.length) throw Error('Missing column: ' + label);

  // estimates before 2024, projections after
  return r => {
    const score = h => {
      const projected = /project|medium|forecast|prediction/.test(norm(h));
      const historical = /histor|estimate|observed/.test(norm(h));
      return year(r) <= 2023
        ? historical ? 2 : projected ? 0 : 1
        : projected ? 2 : historical ? 0 : 1;
    };

    const key = [...keys].sort((a,b) => score(b) - score(a))
      .find(h => numeric(r[h]));

    return key === undefined ? null : Number(r[key]);
  };
}

function combine(rows, fields, select = world) {
  const map = new Map();

  rows.filter(r => select(r) && year(r) >= 1950 && year(r) <= 2100)
    .forEach(r => {
      const y = year(r);
      const point = map.get(y) || {year: y};

      for (const [key, fn] of Object.entries(fields)) {
        const v = fn(r);
        if (numeric(v)) point[key] = v;
      }
      map.set(y, point);
    });

  return [...map.values()].sort((a,b) => a.year - b.year);
}


// age groups sometimes come as smaller groups, so add them together

function ageFields(rows) {
  const total = metric(rows, s => s.startsWith('total'), 'Total');
  const young = metric(rows, s => s.startsWith('under-15s'), 'Under-15s');
  const old = metric(rows, s => s.startsWith('ages 65+'), 'Ages 65+');

  return {
    child: young,
    work: r => {
      const t = total(r);
      const y = young(r);
      const o = old(r);

      if ([t,y,o].some(v => v === null)) return null;
      return t - y - o;
    },
    old: old
  };
}

async function load(key) {
  const response = await fetch('data/' + files[key]);
  if (!response.ok) throw Error('Could not load ' + files[key]);

  const rows = d3.csvParse((await response.text()).replace(/^\uFEFF/, ''));

  if (!rows.some(world)) throw Error('World data missing from ' + files[key]);

  let result;

  if (key === 'fertility') {
    const value = metric(rows, s => /fertility|children per woman|births per woman/.test(s), key);
    result = {rows, value, world: combine(rows, {value}).filter(d => numeric(d.value))};
  }

  if (key === 'population') {
    const value = metric(rows, s => /population/.test(s) && !/growth|change|rate|density|share/.test(s), key);
    result = combine(rows, {value}).filter(d => numeric(d.value));
  }

  if (key === 'births') {
    result = combine(rows, {
      births: metric(rows, s => /birth/.test(s) && !/rate|per woman|per 1000/.test(s), 'births'),
      deaths: metric(rows, s => /death/.test(s) && !/rate|per 1000/.test(s), 'deaths')
    }).filter(d => numeric(d.births) || numeric(d.deaths));
  }

  if (key === 'ages') {
    result = combine(rows, ageFields(rows))
      .filter(d => [d.child,d.work,d.old].every(numeric) && d.child + d.work + d.old > 0);
  }

  if (!(key === 'fertility' ? result.world : result).length)
    throw Error('No usable data in ' + files[key]);

  return result;
}

// graph setup and titles

const charts = {
  fertility: ['Global fertility rate', 'Children per woman', 'fertility'],
  countries: ['Fertility around the world', 'Children per woman', 'fertility'],
  population: ['World population', 'Total population', 'population'],
  births: ['Births and deaths per year', 'Worldwide annual totals', 'births'],
  ages: ['Balance of Generations', '', 'ages']
};

function message(text, type = 'error') {
  const p = document.createElement('p');
  p.className = type;
  p.textContent = text;
  $('chart').replaceChildren(p);
}

function legend(items) {
  $('chart-legend').replaceChildren();

  for (const [label, color, dashed] of items) {
    const item = document.createElement('span');
    item.className = 'legend-item';

    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch' + (dashed ? ' dashed' : '');
    swatch.style.background = color;
    swatch.style.color = color;

    item.append(swatch, document.createTextNode(label));
    $('chart-legend').append(item);
  }
}

function note(text) {
  $('chart-note').textContent = text || '';
}

function tooltip(e,text) {
  const el = $('chart-tooltip');
  const card = el.parentElement.getBoundingClientRect();

  el.textContent = text;
  el.hidden = false;
  el.style.left = Math.max(5, Math.min(e.clientX-card.left+12,
    card.width-el.offsetWidth-8)) + 'px';
  el.style.top = Math.max(5,e.clientY-card.top-el.offsetHeight-12) + 'px';
}

function hideTooltip() {
  $('chart-tooltip').hidden = true;
}

function canvas(label, left = 54, right = 25) {
  const svg = d3.select('#chart').append('svg')
    .attr('viewBox', '0 0 640 330')
    .attr('role','img')
    .attr('aria-label',label);

  const g = svg.append('g').attr('transform', `translate(${left},24)`);

  return {g, w: 640-left-right, h: 269};
}


// line chart used for fertility, population and births/deaths

function lineChart(rows, series, options = {}) {
  const {format = compact, reference = null, projected = true, label = 'Line chart'} = options;
  const {g,w,h} = canvas(label);

  const years = d3.extent(rows,d => d.year);
  const x = d3.scaleLinear().domain(years).range([0,w]);
  const max = d3.max(rows,d => d3.max(series,s => numeric(d[s.key]) ? d[s.key] : 0));
  const y = d3.scaleLinear().domain([0,Math.max(max || 1,reference || 0)]).nice().range([h,0]);

  // shaded region for future years
  if (projected && years[1] > 2023) {
    const start = x(Math.max(years[0],2023.5));

    g.append('rect')
      .attr('x',start).attr('width',w-start)
      .attr('height',h).attr('fill','#e8ede6');

    g.append('text').attr('x',start+6).attr('y',-7)
      .attr('class','chart-label').text('UN projection');
  }

  g.append('g').attr('class','gridlines')
    .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ''));

  g.append('g').attr('class','axis').attr('transform',`translate(0,${h})`)
    .call(d3.axisBottom(x).ticks(5).tickFormat(d3.format('d')));

  g.append('g').attr('class','axis')
    .call(d3.axisLeft(y).ticks(5).tickFormat(format));

  if (reference !== null) {
    g.append('line').attr('x2',w)
      .attr('y1',y(reference)).attr('y2',y(reference))
      .attr('stroke',C.gray).attr('stroke-dasharray','4 4');

    g.append('text').attr('x',5).attr('y',y(reference)-8)
      .attr('class','chart-label').text('Approx. replacement: 2.1');
  }

  for (const s of series) {
    const all = rows.filter(d => numeric(d[s.key]));
    const past = all.filter(d => d.year <= 2023);
    const future = all.filter(d => d.year > 2023);

    const line = d3.line().x(d => x(d.year)).y(d => y(d[s.key]));

    function draw(points,dashed) {
      if (points.length < 2) return;

      g.append('path').datum(points)
        .attr('d',line).attr('fill','none')
        .attr('stroke',s.color).attr('stroke-width',3)
        .attr('stroke-linejoin','round')
        .attr('stroke-dasharray',dashed ? '7 5' : null);
    }

    if (projected) {
      draw(past,false);
      draw([...past.slice(-1),...future],true);
    } else draw(all,false);
  }

  // hover over the graph to get actual numbers

  const cursor = g.append('line').attr('y2',h)
    .attr('stroke',C.gray).attr('stroke-dasharray','3 3')
    .style('display','none');

  g.append('rect').attr('width',w).attr('height',h)
    .attr('fill','transparent')
    .on('pointermove', function(e) {
      const d = nearest(rows,x.invert(d3.pointer(e,this)[0]));

      cursor.attr('x1',x(d.year)).attr('x2',x(d.year)).style('display',null);

      const values = series.filter(s => numeric(d[s.key]))
        .map(s => s.label + ': ' + format(d[s.key])).join(' · ');

      tooltip(e,`${d.year}${d.year > 2023 ? ' (projection)' : ''} · ${values}`);
    })
    .on('pointerleave',() => {
      cursor.style('display','none');
      hideTooltip();
    });
}

// fertility over time

function fertilityChart(d) {
  const rows = d.world.filter(r => r.year <= 2023);
  if (!rows.length) throw Error('Historical fertility data missing');

  lineChart(rows,[{key:'value',label:'Fertility',color:C.green}],{
    format:d3.format('.1f'),
    projected:false,
    reference:2.1,
    label:'Historical global fertility rate'
  });

  legend([['Historical estimate',C.green]]);

}


// compare some countries

function countriesChart(d) {
  const countries = ['South Korea','Japan','United States','India','Nigeria'];
  const yr = d3.max(d.world.filter(r => r.year <= 2023),r => r.year);

  const values = countries.map(name => ({
    name,
    value:d.rows.filter(r => r.Entity === name && year(r) === yr)
      .map(d.value).find(numeric)
  })).filter(r => numeric(r.value));

  if (!values.length) throw Error('Country data missing');

$('chart-subtitle').textContent = 'Children per woman';
  const {g,w,h} = canvas('Fertility by country',124,48);

  const x = d3.scaleLinear()
    .domain([0,Math.max(2.1,d3.max(values,r => r.value))*1.16])
    .nice().range([0,w]);

  const y = d3.scaleBand().domain(values.map(r => r.name))
    .range([0,h]).padding(.32);

  g.append('g').attr('class','axis')
    .call(d3.axisLeft(y).tickSize(0))
    .call(a => a.select('.domain').remove());

  g.append('g').attr('class','axis')
    .attr('transform',`translate(0,${h})`)
    .call(d3.axisBottom(x).ticks(5));

  g.selectAll('rect.bar').data(values).join('rect')
    .attr('class','bar')
    .attr('y',r => y(r.name))
    .attr('width',r => x(r.value))
    .attr('height',y.bandwidth())
    .attr('rx',4)
    .attr('fill',r => r.value < 2.1 ? C.orange : C.green)
    .on('pointermove',(e,r) => tooltip(e,`${r.name}: ${r.value.toFixed(2)} children per woman`))
    .on('pointerleave',hideTooltip);

  g.selectAll('text.value').data(values).join('text')
    .attr('x',r => x(r.value)+7)
    .attr('y',r => y(r.name)+y.bandwidth()/2)
    .attr('dominant-baseline','middle')
    .attr('fill','#263b37')
    .attr('font-size',12)
    .text(r => r.value.toFixed(2));

  // replacement rate marker
  g.append('line').attr('x1',x(2.1)).attr('x2',x(2.1))
    .attr('y2',h).attr('stroke',C.gray)
    .attr('stroke-dasharray','4 4');

  g.append('text').attr('x',x(2.1)).attr('y',-8)
    .attr('text-anchor','middle').attr('class','chart-label')
    .text('2.1 replacement');

  legend([
    ['Below 2.1',C.orange],
    ['At or above 2.1',C.green]
  ]);

}


// population projections

function populationChart(rows) {
  lineChart(rows,[{key:'value',label:'Population',color:C.green}],{
    label:'World population estimates and projections'
  });

  legend([
    ['Historical estimates',C.green],
    ['Medium-scenario projection',C.green,true]
  ]);

}

function birthsChart(rows) {
  lineChart(rows,[
    {key:'births',label:'Births',color:C.green},
    {key:'deaths',label:'Deaths',color:C.orange}
  ],{label:'Global annual births and deaths'});

  legend([
    ['Births',C.green],
    ['Deaths',C.orange],
    ['Projection',C.gray,true]
  ]);


}


// the 100 person graphic

const person = `
  <svg viewBox="0 0 18 23" aria-hidden="true">
    <circle cx="9" cy="4" r="3.3" fill="currentColor"/>
    <path fill="currentColor"
      d="M6 8h6a3 3 0 0 1 3 3v5h-2.5v7H9.8v-7H8.2v7H5.5v-7H3v-5a3 3 0 0 1 3-3Z"/>
  </svg>
`;

function ageChart(rows) {
  const controls = $('chart-controls');
  controls.hidden = false;

  controls.innerHTML = `
    <div class="year-control">
      <output id="age-year-label" for="age-year"></output>
      <input id="age-year" type="range" step="1">
      <div class="year-buttons" id="year-buttons"></div>
    </div>
  `;

  const slider = $('age-year');
  slider.min = rows[0].year;
  slider.max = rows.at(-1).year;
  slider.value = ageYear;

  // quick buttons so you dont have to drag the slider all the way
  for (const yr of [1950,2026,2050,2100]) {
    if (yr < Number(slider.min) || yr > Number(slider.max)) continue;

    const b = document.createElement('button');
    b.textContent = yr;
    b.dataset.year = yr;

    b.onclick = () => {
      slider.value = yr;
      update();
    };

    $('year-buttons').append(b);
  }

  $('chart').innerHTML = `
    <div class="age-grid" aria-hidden="true"></div>
    <div class="age-summary"></div>
      `;

  const grid = document.querySelector('.age-grid');
  const summary = document.querySelector('.age-summary');

  for (let i=0; i<100; i++) {
    const el = document.createElement('span');
    el.className = 'age-person';
    el.innerHTML = person;
    grid.append(el);
  }

  const groups = [
    {key:'child',label:'Ages 0–14',color:C.blue},
    {key:'work',label:'Ages 15–64',color:C.green},
    {key:'old',label:'Ages 65+',color:C.orange}
  ];

  groups.forEach(g => {
    const el = document.createElement('div');
    el.style.setProperty('--accent',g.color);
    el.innerHTML = `<strong></strong><span>${g.label}</span>`;
    summary.append(el);
  });

  function update() {
    const d = nearest(rows,Number(slider.value));
    ageYear = d.year;

    $('age-year-label').textContent = d.year +
    (d.year > 2023 ? ' (projected)' : '');

    const total = d.child+d.work+d.old;
    const shares = groups.map(g => 100*d[g.key]/total);

    const counts = shares.map(Math.floor);

    // rounding so there are always exactly 100 people
    const order = [0,1,2].sort((a,b) =>
      (shares[b]-counts[b]) - (shares[a]-counts[a])
    );

    const remaining = 100-d3.sum(counts);

    for (let i=0; i<remaining; i++) counts[order[i%3]]++;

    [...grid.children].forEach((el,i) => {
      el.style.color = i < counts[0] ? C.blue :
        i < counts[0]+counts[1] ? C.green : C.orange;
    });

    [...summary.children].forEach((el,i) => {
      el.querySelector('strong').textContent = shares[i].toFixed(1)+'%';
    });

    [...$('year-buttons').children].forEach(b => {
      const selected = Number(b.dataset.year) === d.year;
      b.classList.toggle('active',selected);
      b.setAttribute('aria-pressed',selected);
    });

  }

  slider.addEventListener('input',update);
  update();
}


// switching graphs

const renderers = {
  fertility:fertilityChart,
  countries:countriesChart,
  population:populationChart,
  births:birthsChart,
  ages:ageChart
};

function render(key) {
  if (!charts[key]) return;
  active = key;

  const [title,subtitle,file] = charts[key];

  $('chart-title').textContent = title;
  $('chart-subtitle').textContent = subtitle;
  $('chart-source').href = 'https://ourworldindata.org/grapher/'+sources[file];

  $('chart-controls').hidden = true;
  $('chart-controls').replaceChildren();
  $('chart').replaceChildren();

  legend([]);
  note('');
  hideTooltip();

  steps.forEach(s => s.classList.toggle('active',s.dataset.chart === key));

  document.querySelectorAll('[data-jump]').forEach(b => {
    const selected = $(b.dataset.jump).dataset.chart === key;
    b.classList.toggle('active',selected);
    b.setAttribute('aria-pressed',selected);
  });

  if (errors[file]) return message(errors[file]);
  if (!data[file]) return message('Loading data...','loading');

  try {
    renderers[key](data[file]);
  } catch(e) {
    console.error(e);
    message(e.message);
  }
}


// population number on the first page
function hero() {
  if (!data.population) {
    $('population-counter').textContent = 'Unavailable';
    return;
  }

  const population = nearest(data.population, 2025).value;
  $('population-counter').textContent = compact(population);
}


// change the graph depending on scroll position

function setupScroll() {
  document.querySelectorAll('[data-jump]').forEach(b => {
    b.onclick = () => {
      const step = $(b.dataset.jump);
      render(step.dataset.chart);
      step.scrollIntoView({
        behavior:reducedMotion ? 'instant' : 'smooth',
        block:'start'
      });
    };
  });

  let pending = false;

  function update() {
    const mobile = innerWidth <= 800;
    const line = innerHeight*(mobile ? .76 : .50);
    let current = steps[0];

    for (const s of steps) {
      if (s.getBoundingClientRect().top <= line) current = s;
    }

    if (current.dataset.chart !== active) render(current.dataset.chart);
    pending = false;
  }

  function scroll() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(update);
  }

  addEventListener('scroll',scroll,{passive:true});
  addEventListener('resize',scroll);
  scroll();
}


// start everything

async function init() {
  if (typeof d3 === 'undefined') {
    message('D3 could not load');
    return;
  }

  setupScroll();
  render(active);

  await Promise.all(Object.keys(files).map(async key => {
    try {
      data[key] = await load(key);
    } catch(e) {
      errors[key] = e.message;
      console.warn(e);
    }

    if (charts[active][2] === key) render(active);
    if (key === 'population') hero();
  }));
}

init();