import { ConfirmDialog } from '../ui/Sheet';

interface MissingBackupConfirmDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  inSettings?: boolean;
}

export function MissingBackupConfirmDialog({
  open,
  onCancel,
  onConfirm,
  inSettings = false,
}: MissingBackupConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title="Google Drive backup not found"
      confirmLabel="Create new backup"
      tone="primary"
      onCancel={onCancel}
      onConfirm={onConfirm}
      message={
        <p>
          Your previous Google Drive backup wasn&apos;t found—it may have been deleted on another device.
          Create a new backup using the tasks currently on this device? Cancel if you want to sign out
          {inSettings ? '' : ' in Settings'} instead.
        </p>
      }
    />
  );
}
