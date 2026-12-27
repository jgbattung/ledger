import { formatFilterValue } from '@/exercises/filtering'
import type { LibraryFilters } from '@/exercises/filtering'
import { FilterChip } from './FilterChip'
import { FACET_LABELS } from './types'
import type { Facet } from './types'

const FACETS: Facet[] = ['muscle', 'category', 'equipment']

type FilterChipRowProps = {
  filters: LibraryFilters
  onOpenFacet: (facet: Facet) => void
  onClearFacet: (facet: Facet) => void
}

/** Horizontal row of single-select filter chips (LIB-3). Tapping a chip
 * opens its facet's sheet. */
export function FilterChipRow({ filters, onOpenFacet, onClearFacet }: FilterChipRowProps) {
  return (
    <div className="flex gap-2 overflow-x-auto">
      {FACETS.map((facet) => {
        const value = filters[facet]
        return (
          <FilterChip
            key={facet}
            label={FACET_LABELS[facet]}
            value={value === null ? null : formatFilterValue(value)}
            onOpen={() => onOpenFacet(facet)}
            onClear={() => onClearFacet(facet)}
          />
        )
      })}
    </div>
  )
}
