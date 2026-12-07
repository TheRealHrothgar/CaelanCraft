// Caelancraft — the panel shown while the player is aboard a vehicle (DOM). See src/CONTRACTS.md §111.4: the machine and its
// hull, fuel, speed and height, the seats (number keys; taps on a tablet's hotbar), the guns of the seat with what they
// have loaded and left, and a ring where the gun really points (it turns slower than the eye).

/** @param {Document} doc */
export function createVehicleHud(doc) {
  const root = doc.createElement('div');
  root.id = 'vehicle-hud';
  root.className = 'hidden';
  const ring = doc.createElement('div');
  ring.id = 'vehicle-ring';
  ring.className = 'hidden';
  const host = doc.getElementById('hud') || doc.body;
  host.appendChild(root);
  host.appendChild(ring);
  const el = (cls, parent) => {
    const e = doc.createElement('div');
    e.className = cls;
    parent.appendChild(e);
    return e;
  };
  const head = el('vh-head', root);
  const name = el('vh-name', head);
  const nums = el('vh-nums', head);
  const bars = el('vh-bars', root);
  const bar = (label, cls) => {
    const row = el('vh-bar', bars);
    el('vh-label', row).textContent = label;
    const track = el('vh-track', row);
    return { row, fill: el(`vh-fill ${cls}`, track) };
  };
  const hull = bar('Hull', 'hull');
  const fuel = bar('Fuel', 'fuel');
  const seats = el('vh-seats', root);
  const guns = el('vh-guns', root);
  const keys = el('vh-keys', root);
  let sig = '';
  let visible = false;

  const pct = (v) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;

  return {
    /** @param {*} view null hides it */
    show(view) {
      if (!view) {
        if (visible) {
          root.classList.add('hidden');
          ring.classList.add('hidden');
          visible = false;
          sig = '';
        }
        return;
      }
      if (!visible) {
        root.classList.remove('hidden');
        visible = true;
      }
      const s = JSON.stringify(view);
      if (s === sig) return;
      sig = s;
      name.textContent = view.name;
      nums.textContent = view.numbers;
      hull.fill.style.width = pct(view.hull);
      fuel.fill.style.width = pct(view.fuel);
      fuel.row.style.display = view.fuelShown ? '' : 'none';
      seats.textContent = '';
      view.seats.forEach((st, i) => {
        const c = el(`vh-seat${st.here ? ' here' : ''}`, seats);
        c.textContent = `${i + 1} ${st.name}`;
      });
      guns.textContent = '';
      for (const g of view.guns) {
        const r = el(`vh-gun${g.hot ? ' hot' : ''}`, guns);
        el('vh-gun-name', r).textContent = `${g.key} ${g.name}`;
        el('vh-gun-state', r).textContent = g.state;
        const t = el('vh-track', r);
        const f = el(`vh-fill ${g.loading ? 'load' : 'heat'}`, t);
        f.style.width = pct(g.bar);
      }
      keys.textContent = view.keys;
    },
    /** @param {{ x: number, y: number }|null} p  CSS px from the top-left */
    ring(p) {
      if (!p) {
        ring.classList.add('hidden');
        return;
      }
      ring.classList.remove('hidden');
      ring.style.left = `${p.x.toFixed(1)}px`;
      ring.style.top = `${p.y.toFixed(1)}px`;
    },
    dispose() {
      root.remove();
      ring.remove();
    },
  };
}
