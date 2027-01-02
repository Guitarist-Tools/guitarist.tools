import { lazy, memo, Suspense } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import type { BarColumnGeometry, TabStaffLayout, TabTieNeighbors } from '../../domain/tabSheetLayout';
import { areStaffLayoutsEqual } from '../../domain/tabStaffLayout';

export interface StaffMeasureProps extends TabTieNeighbors {
  staff: TabStaffLayout;
  bar: TabBar;
  geometry: BarColumnGeometry;
  prevBar?: TabBar | null;
  nextBarFirstCol?: TabColumn;
  isLastBar?: boolean;
  leadPadPx?: number;
}

const Notation = lazy(() => import('./TabStaffSvg'));

function areStaffMeasurePropsEqual(prev: StaffMeasureProps, next: StaffMeasureProps): boolean {
  return (
    areStaffLayoutsEqual(prev.staff, next.staff) &&
    prev.bar === next.bar &&
    prev.geometry === next.geometry &&
    prev.prevBar === next.prevBar &&
    prev.nextBarFirstCol === next.nextBarFirstCol &&
    prev.isLastBar === next.isLastBar &&
    prev.leadPadPx === next.leadPadPx &&
    prev.tieSourceBar === next.tieSourceBar &&
    prev.tieSourceWidthPx === next.tieSourceWidthPx &&
    prev.tieSourceLeadPadPx === next.tieSourceLeadPadPx &&
    prev.tieTargetBar === next.tieTargetBar &&
    prev.tieTargetWidthPx === next.tieTargetWidthPx &&
    prev.tieTargetLeadPadPx === next.tieTargetLeadPadPx
  );
}

// Reserve the full row while the engraving glyphs load to keep scroll positions stable.
export const TabStaffMeasure = memo(function TabStaffMeasure(props: StaffMeasureProps) {
  return <Suspense fallback={<div style={{ height: props.staff.heightPx }} />}>
    <Notation {...props} />
  </Suspense>;
}, areStaffMeasurePropsEqual);

export const TabStaffClef = memo(function TabStaffClef({ staff }: { staff: TabStaffLayout }) {
  return <Suspense fallback={<div style={{ height: staff.heightPx }} />}>
    <Notation staff={staff} />
  </Suspense>;
}, (prev, next) => areStaffLayoutsEqual(prev.staff, next.staff));
