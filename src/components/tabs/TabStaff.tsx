import { lazy, memo, Suspense } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import type { BarColumnGeometry, TabStaffLayout } from '../../domain/tabSheetLayout';

export interface StaffMeasureProps {
  staff: TabStaffLayout;
  bar: TabBar;
  geometry: BarColumnGeometry;
  nextBarFirstCol?: TabColumn;
}

const Notation = lazy(() => import('./TabStaffSvg'));

// Reserve the full row while the engraving glyphs load to keep scroll positions stable.
export const TabStaffMeasure = memo(function TabStaffMeasure(props: StaffMeasureProps) {
  return <Suspense fallback={<div style={{ height: props.staff.heightPx }} />}>
    <Notation {...props} />
  </Suspense>;
});

export function TabStaffClef({ staff }: { staff: TabStaffLayout }) {
  return <Suspense fallback={<div style={{ height: staff.heightPx }} />}>
    <Notation staff={staff} />
  </Suspense>;
}
