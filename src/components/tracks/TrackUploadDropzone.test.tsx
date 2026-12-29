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
  supportsStemFission?: boolean;
}): string {
  const practiceValue = createPracticeValue(options?.defaultMode ?? 'stem_fission');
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
          supportsStemFission: options?.supportsStemFission ?? true,
          errorMessage: null,
          onSubmit: () => {},
        }),
      ),
    ),
  );
}

function renderReseparateModal(
  mode: SeparationMode = 'fast_6stem',
  options?: { supportsStemFission?: boolean; supportsSixStemRoformer?: boolean },
): string {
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
          supportsSixStemRoformer: options?.supportsSixStemRoformer ?? true,
          supportsStemFission: options?.supportsStemFission ?? true,
          onClose: () => {},
          onConfirm: async () => {},
        }),
      ),
    ),
  );
}

describe('TrackUploadDropzone separation quality UI', () => {
  it('renders Fast and Studio in order with model subtitles, Recommended badge, and tradeoffs tooltip', () => {
    const html = renderDropzone({ defaultMode: 'stem_fission' });

    expect(html).toContain('Separation quality');
    expect(html).toContain('Explain separation quality tradeoffs');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('Speed vs. separation quality');

    const fastIdx = html.indexOf('<strong>Fast</strong>');
    const studioIdx = html.indexOf('<strong>Studio</strong>');
    expect(fastIdx).toBeGreaterThan(-1);
    expect(studioIdx).toBeGreaterThan(fastIdx);

    expect(html).toContain('HT-Demucs');
    expect(html).toContain('Stem Fission + HT-Demucs');
    expect(html).toContain('Recommended');
    expect(html).toContain('Separate lead and rhythm guitar');
    expect(html).not.toContain('<strong>Balanced</strong>');
    expect(html).not.toContain('Extra vocal cleanup');
  });

  it('falls back to BS-RoFormer SW for Studio when Stem Fission is unsupported on the host', () => {
    const html = renderDropzone({
      defaultMode: 'stem_fission',
      supportsStemFission: false,
      supportsSixStemRoformer: true,
    });
    expect(html).toContain('<strong>Studio</strong>');
    expect(html).toContain('BS-RoFormer SW');
    expect(html).not.toContain('Stem Fission + HT-Demucs');
  });

  it('falls back to MDX-Net + HT-Demucs for Studio on legacy Intel macOS', () => {
    const html = renderDropzone({
      defaultMode: 'stem_fission',
      supportsStemFission: false,
      supportsSixStemRoformer: false,
    });
    expect(html).toContain('<strong>Studio</strong>');
    expect(html).toContain('MDX-Net + HT-Demucs');
    expect(html).not.toContain('Stem Fission + HT-Demucs');
    expect(html).not.toContain('BS-RoFormer SW');
  });

  it('renders two clean options (Studio and Fast) and tradeoffs tooltip in ReseparateTrackModal', () => {
    const html = renderReseparateModal('fast_6stem');
    expect(html).toContain('Separation quality');
    expect(html).toContain('Explain separation quality tradeoffs');
    expect(html).toContain('<strong>Studio</strong>');
    expect(html).toContain('Stem Fission + HT-Demucs');
    expect(html).toContain('<strong>Fast</strong>');
    expect(html).toContain('HT-Demucs');
    expect(html).not.toContain('<strong>Balanced</strong>');
  });
});
