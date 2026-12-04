// Imported first by main.tsx. Desktop apps installed before the rename to Kage expose their bridge
// as window.mediaNinja, and updating the server doesn't update them, so they get window.kage too.
if (!window.kage && window.mediaNinja) window.kage = window.mediaNinja;

export {};
