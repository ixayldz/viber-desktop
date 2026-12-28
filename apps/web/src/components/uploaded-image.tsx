import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { imageUrl } from '../lib/uploads';

export function UploadedImage({
  id,
  alt = '',
  zoom = false,
}: {
  id: string;
  alt?: string;
  zoom?: boolean;
}) {
  const { t } = useTranslation();
  const [large, setLarge] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true;
    void imageUrl(id)
      .then((u) => active && setUrl(u))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id]);
  if (!url) return null;
  if (!zoom) return <img src={url} alt={alt} />;
  return (
    <button
      type="button"
      aria-expanded={large}
      title={t(large ? 'browser.smaller' : 'browser.larger')}
      onClick={() => setLarge(!large)}
    >
      <img src={url} alt={alt} />
    </button>
  );
}
