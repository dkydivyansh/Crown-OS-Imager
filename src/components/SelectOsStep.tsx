import { useMemo } from 'react';
import type { CrownEdition } from '../data/mockData';
import AnimatedList, { type AnimatedListItem } from './AnimatedList';

interface SelectOsStepProps {
  editions: CrownEdition[];
  selectedEdition: CrownEdition | null;
  onSelect: (edition: CrownEdition) => void;
}

interface EditionListItem extends AnimatedListItem {
  edition: CrownEdition;
}

export function SelectOsStep({
  editions,
  selectedEdition,
  onSelect,
}: SelectOsStepProps) {
  const listItems: EditionListItem[] = useMemo(
    () =>
      editions.map((edition) => ({
        id: edition.id,
        title: edition.name,
        description: `${edition.version} · ${edition.arch}`,
        meta: edition.sizeLabel,
        badge: edition.recommended ? 'Recommended' : undefined,
        badgeTone: edition.recommended ? 'amber' : 'neutral',
        edition,
      })),
    [editions]
  );

  const selectedIndex = selectedEdition
    ? listItems.findIndex((item) => item.edition.id === selectedEdition.id)
    : -1;

  return (
    <div className="flex min-h-[430px] w-full flex-col justify-center">
      <h2 className="mb-4 text-xl font-semibold tracking-tight text-white">
        Select System Image
      </h2>

      <AnimatedList
        items={listItems}
        selectedIndex={selectedIndex}
        onItemSelect={(item) => onSelect(item.edition)}
        animation="slide"
        theme="dark"
        maxHeightClassName="max-h-[390px]"
      />
    </div>
  );
}
