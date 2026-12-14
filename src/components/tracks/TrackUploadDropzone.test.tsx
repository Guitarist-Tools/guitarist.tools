import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import type { SeparationMode, TrackJobRecord } from '../../tracks/types';
import { ReseparateTrackModal } from './ReseparateTrackModal';
import { TrackUploadDropzone } from './TrackUploadDropzone';

function createPracticeValue(defaultSeparationMode: SeparationMode): PracticeContextValue {
  const initial = createInitialPracticeData();
  return {
    data: {
      ...initial,
      trackStudio: {
        ...initial.trackStudio,
        defaultSeparationMode,
      },
    },
    updateTrackStudioPrefs: () => {},
  } as unknown as PracticeContextValue;
}

function renderDropzone(options?: {
  defaultMode?: SeparationMode;
  supportsSixStemRoformer?: boolean;
}): string {
  const practiceValue = createPracticeValue(options?.defaultMode ?? 'ultra_roformer_6s');
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: practiceValue },
      createElement(
        I18nProvider,
        null,
        createElement(TrackUploadDropzone, {
          isUploading: false,
          isEngineReady: true,
          supportsSixStemRoformer: options?.supportsSixStemRoformer ?? true,
          errorMessage: null,
          onSubmit: () => {},
        }),
      ),
    ),
  );
}

function renderReseparateModal(mode: SeparationMode = 'ensemble'): string {
  const practiceValue = createPracticeValue(mode);
  const job = {
    id: 'job-1',
    filename: 'demo-track.mp3',
    status: 'completed',
    mode,
    output_format: 'wav',
    split_guitar: true,
    created_at: '2026-01-01T00:00:00Z',
    progress: 100,
    stems: [],
  } as unknown as TrackJobRecord;

  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: practiceValue },
      createElement(
        I18nProvider,
        null,
        createElement(ReseparateTrackModal, {
          job,
          supportsSixStemRoformer: true,
          onClose: () => {},
          onConfirm: async () => {},
        }),
      ),
    ),
  );
}

describe('TrackUploadDropzone separation quality UI', () => {
  it('renders Fast, Balanced, and Ultra in order with muted model subtitles and one-sentence tradeoffs', () => {
    const html = renderDropzone({ defaultMode: 'ultra_roformer_6s' });

    expect(html).toContain('Separation quality');
    expect(html).toContain('Explain separation quality tradeoffs');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('Speed vs. separation quality');

    const fastIdx = html.indexOf('<strong>Fast</strong>');
    const balancedIdx = html.indexOf('<strong>Balanced</strong>');
    const ultraIdx = html.indexOf('<strong>Ultra</strong>');
    expect(fastIdx).toBeGreaterThan(-1);
    expect(balancedIdx).toBeGreaterThan(fastIdx);
    expect(ultraIdx).toBeGreaterThan(balancedIdx);

    expect(html).toContain('HT-Demucs');
    expect(html).toContain('MDX-Net + HT-Demucs');
    expect(html).toContain('BS-RoFormer SW');
    expect(html).toContain('Recommended');
    expect(html).toContain(
      'Fastest option for quick practice, with slightly more bleed between vocals and instruments.',
    );
    expect(html).toContain(
      'Cleaner vocals than Fast with a moderate wait, though low guitars and bass can still overlap.',
    );
    expect(html).toContain(
      'Takes longer to process, but delivers the cleanest guitar and bass separation across all registers.',
    );
    expect(html).toContain('Extra vocal cleanup');
    expect(html).toContain('BS-RoFormer');
  });

  it('hides the Ultra extra vocal cleanup option when Fast is selected', () => {
    const html = renderDropzone({ defaultMode: 'fast_6stem' });
    expect(html).toContain('Separate lead and rhythm guitar');
    expect(html).not.toContain('ultraSubOption');
    expect(html).not.toContain(
      'Cleanest vocals with minimal bleed into guitars, at the cost of roughly double the processing time.',
    );
  });

  it('falls back to Ultra Vocals on platforms without 6-stem BS-RoFormer support', () => {
    const html = renderDropzone({
      defaultMode: 'ultra_roformer_6s',
      supportsSixStemRoformer: false,
    });
    expect(html).toContain('<strong>Ultra Vocals</strong>');
    expect(html).toContain('BS-RoFormer + HT-Demucs');
    expect(html).not.toContain('BS-RoFormer SW');
    expect(html).not.toContain('ultraSubOption');
  });

  it('renders plain-language tiers, model subtitles, and tradeoffs tooltip in ReseparateTrackModal', () => {
    const html = renderReseparateModal('fast_6stem');
    expect(html).toContain('Separation quality');
    expect(html).toContain('Explain separation quality tradeoffs');
    expect(html).toContain('<strong>Ultra</strong>');
    expect(html).toContain('BS-RoFormer SW');
    expect(html).toContain('<strong>Ultra + Extra Vocal Cleanup</strong>');
    expect(html).toContain('BS-RoFormer Vocals + SW');
    expect(html).toContain('<strong>Balanced</strong>');
    expect(html).toContain('MDX-Net + HT-Demucs');
    expect(html).toContain('<strong>Fast</strong>');
    expect(html).toContain('HT-Demucs');
  });
});
