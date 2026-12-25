export interface PickerOptionValue {
  id: string;
  value: string;
  position: number;
}

export interface PickerOption {
  id: string;
  name: string;
  position: number;
  values: PickerOptionValue[];
}

export interface PickerVariant {
  id: string;
  optionValueIds: string[];
  inStock: boolean;
}

export function matchingVariant(
  variants: PickerVariant[],
  selectedValueIds: readonly string[],
): PickerVariant | undefined {
  const selected = new Set(selectedValueIds);
  return variants.find(
    (variant) =>
      variant.optionValueIds.length === selected.size &&
      variant.optionValueIds.every((valueId) => selected.has(valueId)),
  );
}

export function valueIsAvailable(
  variants: PickerVariant[],
  selectedValueIds: readonly string[],
  valueId: string,
): boolean {
  const candidate = new Set(selectedValueIds);
  candidate.delete(valueId);
  candidate.add(valueId);
  return variants.some(
    (variant) =>
      variant.inStock &&
      [...candidate].every((selected) => variant.optionValueIds.includes(selected)),
  );
}
