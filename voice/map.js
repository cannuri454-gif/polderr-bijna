// Real OpenStreetMap geography rendered locally from an attributed ODbL extract.
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const source = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';

export function createIncidentMap({ location, onSelect }) {
  const L = window.L;
  const caption = document.getElementById('map-caption');
  if (!L) { caption.textContent = 'The street map could not be loaded. Reload to retry.'; return null; }
  const map = L.map('leaflet-map', { zoomControl: false, scrollWheelZoom: true,
    attributionControl: true, minZoom: 15, maxZoom: 19,
    zoomAnimation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    preferCanvas: true }).setView([location.lat, location.lng], 15);
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution(source);
  map.createPane('local-geography');
  map.getPane('local-geography').style.zIndex = 190;
  map.getPane('local-geography').style.pointerEvents = 'none';
  map.createPane('street-labels');
  map.getPane('street-labels').style.zIndex = 195;
  map.getPane('street-labels').style.pointerEvents = 'none';
  const markers = L.layerGroup().addTo(map);
  const streetLabels = L.layerGroup().addTo(map);
  let fitted = false;
  let positions = [];
  let shownLabels = [];
  let landmarkLabels = [];

  function captionText() { caption.textContent = 'Leiden · OpenStreetMap'; }
  function vectorStyle(feature) {
    const kind = feature.properties.kind;
    const road = feature.properties.highway;
    if (kind === 'building') return { color: '#aebbc9', weight: .7, opacity: .65, fillColor: '#e2e7ed', fillOpacity: .9 };
    if (kind === 'green') return { color: '#d8e3d7', weight: .5, fillColor: '#e5ede3', fillOpacity: .9 };
    if (kind === 'water') return { color: '#c5ddec', weight: .5, fillColor: '#c5ddec', fillOpacity: 1 };
    if (kind === 'waterway') return { color: '#c5ddec', weight: 3, opacity: 1 };
    if (['footway','cycleway','path','pedestrian','steps'].includes(road)) return { color: road === 'cycleway' ? '#c0b3a5' : '#c7cdd4', weight: 1.6, opacity: .85, dashArray: '3 3' };
    return { color: '#ffffff', weight: ['primary','secondary','tertiary'].includes(road) ? 6 : 3.5, opacity: 1 };
  }
  function updateLabels() {
    streetLabels.clearLayers();
    const zoom = map.getZoom();
    for (const item of shownLabels) {
      if (zoom < 16 && !['Einsteinweg','Zernikedreef','Niels Bohrweg','Wassenaarseweg','Archimedesweg'].includes(item.name)) continue;
      L.marker(item.coords, { pane: 'street-labels', interactive: false, keyboard: false,
        icon: L.divIcon({className:'street-name',html:`<span>${safe(item.name)}</span>`,iconSize:[150,18],iconAnchor:[75,9]}) }).addTo(streetLabels);
    }
    if (zoom >= 15) for (const item of landmarkLabels) {
      L.marker(item.coords,{pane:'street-labels',interactive:false,keyboard:false,
        icon:L.divIcon({className:'landmark-name',html:`<span>${safe(item.name)}</span>`,iconSize:[120,30],iconAnchor:[60,15]})}).addTo(streetLabels);
    }
  }
  fetch('./data/leiden.geojson').then(response => {
    if (!response.ok) throw new Error('map_data_unavailable');
    return response.json();
  }).then(data => {
    // Land and buildings sit below roads. Every shape follows the actual OSM geometry.
    const ordered = {...data, features: [...data.features].sort((a,b) => ({green:0,water:1,building:2,waterway:3,road:4}[a.properties.kind] - {green:0,water:1,building:2,waterway:3,road:4}[b.properties.kind]))};
    L.geoJSON(ordered, {pane:'local-geography',interactive:false,style:vectorStyle}).addTo(map);
    // Leave room for the map header and wide projector view when fitting markers.
    map.setMaxBounds([[data.bbox[1]-.004,data.bbox[0]-.01],[data.bbox[3]+.004,data.bbox[2]+.01]]);
    const named = new Map();
    for (const feature of data.features) {
      if (feature.properties.kind !== 'road' || !feature.properties.name || !['primary','secondary','tertiary','residential','unclassified'].includes(feature.properties.highway)) continue;
      const coords = feature.geometry.coordinates.filter(([lng,lat])=>lng>=4.455&&lng<=4.474&&lat>=52.162&&lat<=52.173);
      if (!coords.length) continue;
      const previous = named.get(feature.properties.name);
      if (!previous || coords.length > previous.length) named.set(feature.properties.name, coords);
    }
    shownLabels = [...named].map(([name,coords])=>({name,coords:[...coords[Math.floor(coords.length/2)]].reverse()}));
    landmarkLabels = data.features.filter(feature=>feature.properties.kind==='building'&&['Gorlaeusgebouw','Huygens','Oort','Sylvius Laboratorium','Collegezalengebouw'].includes(feature.properties.name)&&feature.geometry.type==='Polygon').map(feature=>{
      const points=feature.geometry.coordinates[0];
      const lats=points.map(point=>point[1]),lngs=points.map(point=>point[0]);
      return {name:feature.properties.name,coords:[(Math.min(...lats)+Math.max(...lats))/2,(Math.min(...lngs)+Math.max(...lngs))/2]};
    });
    updateLabels(); captionText();
    if (positions.length) recenter();
  }).catch(()=>{ caption.textContent = 'Map unavailable · reload to retry'; });
  map.on('zoomend',updateLabels);
  const resize = new ResizeObserver(()=>{
    map.invalidateSize({animate:false,pan:false});
    if (positions.length) recenter();
  });
  resize.observe(document.getElementById('leaflet-map'));

  function recenter() {
    if (!positions.length) return;
    map.fitBounds(positions, {paddingTopLeft:[30,110], paddingBottomRight:[30,45],maxZoom:16,animate:false});
  }
  return { map, recenter,
    update(cases,selectedId,newCaseId) {
      markers.clearLayers(); positions=[];
      for (const item of cases) {
        if (!Number.isFinite(item.lat)||!Number.isFinite(item.lng))continue;
        const point=[item.lat,item.lng];positions.push(point);
        const total=item.stats?.total??item.reports?.length??0;
        const selected=item.id===selectedId;
        const demo=item.reports?.every(report=>report.isDemo);
        if (selected) L.circle(point,{radius:45,color:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),weight:1,fillColor:getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),fillOpacity:.12,interactive:false}).addTo(markers);
        const marker=L.marker(point,{icon:L.divIcon({className:'map-cluster-icon',html:`<span class="map-cluster ${selected?'selected':''} ${item.id===newCaseId?'just-added':''}">${total}<i></i></span>`,iconSize:[38,43],iconAnchor:[19,39]}),title:`${item.locationName} · ${total} ${demo?'example ':''}reports`,keyboard:true});
        marker.bindTooltip(`<strong>${safe(item.locationName)}</strong><br>${total} ${demo?'example ':''}reports · ${safe(item.status?.replaceAll('_',' ')||'new')}`,{direction:'top',offset:[0,-39]});
        marker.on('click',()=>{
          marker.closeTooltip();
          onSelect(item.id);
          requestAnimationFrame(()=>map.eachLayer(layer=>{if(layer instanceof L.Tooltip)map.removeLayer(layer);}));
        });marker.addTo(markers);
        marker.getElement()?.setAttribute('aria-label',`${item.locationName} · ${total} ${demo?'example ':''}reports`);
      }
      if (!fitted && positions.length){requestAnimationFrame(recenter);fitted=true;}
    }
  };
}
