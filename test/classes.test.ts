import { describe, expect, it, vi } from 'vitest';
import { createVirtualTable } from '../src/renderers/table';
import { createViewer } from '../src/viewer';

describe('class names for host styling', () => {
  it('marks table parts, but not the spacer rows', () => {
    const c = document.createElement('div');
    createVirtualTable(c, [['a', 'b']]);
    expect(c.querySelector('div.wfv-table-scroller > table.wfv-table')).not.toBeNull();
    expect(c.querySelectorAll('tr.wfv-row')).toHaveLength(1);
    expect(c.querySelectorAll('td.wfv-cell')).toHaveLength(2);
  });
  it('marks the inline error', async () => {
    const c = document.createElement('div');
    await createViewer(c, { onError: vi.fn() }).open(new Blob(['\0\0\0'])).catch(() => {});
    expect(c.querySelector('.wfv-error[role="alert"]')).not.toBeNull();
  });
});
