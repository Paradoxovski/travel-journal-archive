import { useParams } from 'react-router-dom';
import { JournalEditor } from '../../features/editor/JournalEditor';

export function AdminJournalEditorPage() {
  const { id } = useParams<{ id: string }>();
  if (!id) {
    return null;
  }
  return <JournalEditor journalId={id} />;
}
