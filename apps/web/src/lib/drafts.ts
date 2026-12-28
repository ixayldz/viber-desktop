import type { UploadId, UserInput } from '@viber-desktop/contracts';

export interface Attached {
  id: UploadId;
  name: string;
  image: boolean;
}
export interface Draft {
  text: string;
  attached: Attached[];
}
const drafts = new Map<string, Draft>();

// What was typed but not sent stays with its task while the person looks at another one.
export const readDraft = (key: string): Draft => drafts.get(key) ?? { text: '', attached: [] };
export function keepDraft(key: string, draft: Draft) {
  if (draft.text || draft.attached.length) drafts.set(key, draft);
  else drafts.delete(key);
}
export const draftOf = ({ text, images = [], files = [] }: UserInput): Draft => ({
  text,
  attached: [
    ...images.map(({ uploadId }) => ({ id: uploadId, name: '', image: true })),
    ...files.map(({ uploadId, name }) => ({ id: uploadId, name, image: false })),
  ],
});
