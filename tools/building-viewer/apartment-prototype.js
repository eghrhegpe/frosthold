// Experimental preview only: no construction, housing, logistics or save registration.
// The access tile and physical door share the same local X axis (+Z is front).
const VIEWER_APARTMENT = 'apartment';
const VIEWER_APARTMENT_DEFAULT = VIEWER_APARTMENT_STUDY.variants[0].id;

function installApartmentPrototype() {
  const { w, d, beds, variants } = VIEWER_APARTMENT_STUDY;
  buildingDefs[VIEWER_APARTMENT] = { label: '三层公寓（研究预览）', w, d, beds, prototype: true };
  registerBuildingModel(VIEWER_APARTMENT, apartmentPrototypeModel);
  for (const { id, label, accessPoints } of variants) {
    registerBuildingVariant(VIEWER_APARTMENT, id, { label, prototype: true, accessPoints });
  }
}

function apartmentPrototypeModel(g, ctx) {
  const key = ctx.variant || VIEWER_APARTMENT_DEFAULT;
  const { accessPoints } = VIEWER_APARTMENT_STUDY.variants.find(({ id }) => id === key);
  buildApartmentModel(g, ctx, key, accessPoints);
}
