import { describe, expect, it } from 'vitest';
import {
  chooseCreatedBackupWinner,
  driveFileResourcePath,
  isSafeDriveFileId,
  orderBackupFileIdsNewestFirst,
  planCreatedBackupReconcile,
  selectBackupFileId,
} from '../driveBackupPlan';
describe('Drive backup file id', () => {
  it('keeps the remembered id when it is still in the list', () => {
    expect(selectBackupFileId('older', ['newest', 'older', 'ancient'])).toBe('older');
  });

  it('uses the newest safe id when nothing is remembered', () => {
    expect(selectBackupFileId(null, ['newest', 'older'])).toBe('newest');
  });

  it('ignores ids that could change the request path', () => {
    expect(isSafeDriveFileId('abc-DEF_123')).toBe(true);
    expect(isSafeDriveFileId('foo/bar')).toBe(false);
    expect(isSafeDriveFileId('foo?alt=json')).toBe(false);
    expect(selectBackupFileId(null, ['foo/bar', 'foo?x', 'safeId'])).toBe('safeId');
    expect(() => driveFileResourcePath('foo/bar')).toThrow(/Invalid Drive file id/);
    expect(driveFileResourcePath('safeId')).toBe('/files/safeId');
  });

  it('picks the same id on a second pass', () => {
    const first = selectBackupFileId(null, ['newest', 'older']);
    expect(selectBackupFileId(first, ['newest', 'older'])).toBe(first);
    expect(selectBackupFileId(first, ['older', 'newest'])).toBe(first);
  });

  it('orders Drive files newest-first by modifiedTime client-side', () => {
    expect(
      orderBackupFileIdsNewestFirst([
        { id: 'older', modifiedTime: '2026-11-01T10:00:00.000Z' },
        { id: 'newest', modifiedTime: '2026-11-23T10:00:00.000Z' },
        { id: 'middle', modifiedTime: '2026-11-15T10:00:00.000Z' },
      ])
    ).toEqual(['newest', 'middle', 'older']);
  });

  it('places dated files before undated ones and preserves input order when modifiedTime is absent', () => {
    expect(
      orderBackupFileIdsNewestFirst([
        { id: 'undated-1' },
        { id: 'older', modifiedTime: '2026-11-01T10:00:00.000Z' },
        { id: 'invalid', modifiedTime: 'not-a-date' },
        { id: 'newest', modifiedTime: '2026-11-23T10:00:00.000Z' },
      ])
    ).toEqual(['newest', 'older', 'undated-1', 'invalid']);

    expect(
      orderBackupFileIdsNewestFirst([{ id: 'first' }, { id: 'second' }, { id: 'third' }])
    ).toEqual(['first', 'second', 'third']);
  });

  it('keeps the earlier race file and deletes the later one from either device', () => {
    const files = [
      { id: 'later-file', createdTime: '2026-12-13T12:00:02.000Z' },
      { id: 'earlier-file', createdTime: '2026-12-13T12:00:00.000Z' },
    ];
    expect(planCreatedBackupReconcile('later-file', files)).toEqual({ keepId: 'earlier-file', deleteIds: ['later-file'] });
    expect(planCreatedBackupReconcile('earlier-file', files)).toEqual({ keepId: 'earlier-file', deleteIds: ['later-file'] });
  });

  it('tie-breaks equal createdTime by the lower file id', () => {
    const files = [
      { id: 'b-file', createdTime: '2026-12-13T12:00:00.000Z' },
      { id: 'a-file', createdTime: '2026-12-13T12:00:00.000Z' },
    ];
    expect(planCreatedBackupReconcile('b-file', files)).toEqual({ keepId: 'a-file', deleteIds: ['b-file'] });
    expect(planCreatedBackupReconcile('a-file', files)).toEqual({ keepId: 'a-file', deleteIds: ['b-file'] });
  });

  it('drops only the file just created when an older backup already exists', () => {
    const files = [
      { id: 'our-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
      { id: 'old-quiet', createdTime: '2026-11-01T00:00:00.000Z', modifiedTime: '2026-11-02T00:00:00.000Z' },
      { id: 'old-active', createdTime: '2026-10-01T00:00:00.000Z', modifiedTime: '2026-12-12T00:00:00.000Z' },
    ];
    expect(planCreatedBackupReconcile('our-file', files)).toEqual({ keepId: 'old-active', deleteIds: ['our-file'] });
  });

  it('treats a file created exactly two minutes earlier as already established', () => {
    const files = [
      { id: 'our-file', createdTime: '2026-12-13T12:02:00.000Z', modifiedTime: '2026-12-13T12:02:00.000Z' },
      { id: 'old-file', createdTime: '2026-12-13T12:00:00.000Z', modifiedTime: '2026-12-13T12:00:00.000Z' },
      { id: 'race-file', createdTime: '2026-12-13T12:01:59.000Z', modifiedTime: '2026-12-13T12:01:59.000Z' },
    ];
    expect(planCreatedBackupReconcile('our-file', files)).toEqual({ keepId: 'old-file', deleteIds: ['our-file'] });
  });

  it('keeps a single rechecked file and does not delete when this device file is already gone', () => {
    expect(planCreatedBackupReconcile('our-file', [{ id: 'our-file', createdTime: '2026-12-13T12:00:00.000Z' }])).toEqual({ keepId: 'our-file', deleteIds: [] });
    expect(planCreatedBackupReconcile('our-file', [{ id: 'peer-file', createdTime: '2026-12-13T12:00:00.000Z' }])).toEqual({ keepId: 'peer-file', deleteIds: [] });
  });

  it('does not delete a peer whose createdTime is missing', () => {
    expect(planCreatedBackupReconcile('our-file', [
      { id: 'our-file', createdTime: '2026-12-13T12:00:00.000Z' },
      { id: 'undated-peer' },
    ])).toEqual({ keepId: 'undated-peer', deleteIds: ['our-file'] });
  });

  it('chooses the dated file over one with no createdTime', () => {
    expect(chooseCreatedBackupWinner([
      { id: 'undated' },
      { id: 'dated', createdTime: '2026-12-13T12:00:00.000Z' },
    ])).toBe('dated');
  });
});
