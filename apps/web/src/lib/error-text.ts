import { QUOTA_EXHAUSTED, SUBSCRIPTION_UNAVAILABLE } from '@viber-desktop/contracts';
import i18next from 'i18next';

// The daemon reports in English. These are the messages a person can meet in daily use.
// A part in braces stands for a name and is copied into the translation.
export const turkish: Record<string, string> = {
  [SUBSCRIPTION_UNAVAILABLE]:
    'Oturum açık ancak sağlayıcı abonelik erişimini reddetti. Hesabındaki plan ve ödeme durumunu kontrol et veya başka bir sağlayıcı seç.',
  PROVIDER_QUOTA_EXHAUSTED:
    'Bu modelin kotası doldu. Yenilenmesini bekleyebilir veya başka bir modelle devam edebilirsin.',
  'Critical handoff context exceeds the limit. Review the conversation before continuing.':
    'Mesajların ve kararların başka bir modele eksiksiz aktarılamayacak kadar uzun. Önceki modelle devam et veya özetle yeni bir görev başlat.',
  'The files of this task are still in use':
    'Görevin dosyalarını başka bir program kullanıyor. O programı kapatıp mesajı yeniden gönder.',
  'Sandbox setup did not finish':
    'Kurulum tamamlanmadı. Açılan Windows penceresinde izin verip yeniden dene.',
  'The sandbox needs Codex and Git for Windows':
    'Korumalı alan için Codex ve Git for Windows kurulu olmalı.',
  'The checks still fail after 3 automatic fixes':
    'Üç düzeltmeden sonra da kontroller geçmedi. Otomatik düzeltme kapatıldı.',
  'The automatic fix was stopped': 'Düzeltme yarıda kaldı. Otomatik düzeltme kapatıldı.',
  "The fix did not pass the project's own checks and was not pushed":
    'Düzeltme projenin kendi kontrollerinden geçmedi, bu yüzden gönderilmedi.',
  'The model found nothing to change': 'Model değiştirecek bir şey bulmadı. Yanıtına bak.',
  'The fix changes a workflow or a secret file. Review it before you push it':
    'Düzeltme bir workflow veya gizli dosyayı değiştiriyor. İnceleyip kendin gönder.',
  'The task has changes that are not in the pull request yet':
    'Görevde PR’a gönderilmemiş değişiklikler var. Önce onları gönder.',
  'The branch has newer commits on GitHub than this task':
    'GitHub’daki dalda bu görevde olmayan commit’ler var.',
  'A team needs at least one member that does the work':
    'Ekipte işi yapan en az bir model olmalı. Yalnızca doğrulayıcı yetmez.',
  'The code of this note no longer exists':
    'Bu notun bağlı olduğu kod artık yok. Notu silebilirsin.',
  'This task has no pull request': 'Bu görevin PR’ı yok.',
  'Automatic fixes need a task with its own folder':
    'Otomatik düzeltme, kendi klasöründe çalışan ve dosya değiştirebilen görevlerde kullanılabilir.',
  'GitHub: {name}': 'GitHub durumu okunamadı: {name}',
  'File too large': 'Dosya 20 MB sınırını aşıyor.',
  'Upload failed': 'Dosya yüklenemedi. Klasör eklenemez, dosyaları tek tek seç.',
  'Another thread is already running on this workspace path':
    'Bu klasörde başka bir görev çalışıyor. Bitmesini bekle veya Git’i başlat, böylece görevler ayrı kopyalarda çalışır.',
  'Another thread is currently running in this workspace path':
    'Bu klasörde başka bir görev çalışıyor. Bitmesini bekle veya durdur.',
  'Workspace busy':
    'Görev veya proje klasörü şu anda kullanılıyor. Çalışan görevin bitmesini bekle.',
  'Workspace is busy':
    'Görev veya proje klasörü şu anda kullanılıyor. Çalışan görevin bitmesini bekle.',
  'Project workspace is busy': 'Proje klasöründe bir görev çalışıyor. Bitmesini bekle.',
  'Snapshot operation in progress': 'Dosyalar kaydediliyor. Birkaç saniye sonra yeniden dene.',
  'Integration in progress': 'Birleştirme sürüyor. Bitince yeniden dene.',
  'Thread already has an active turn': 'Bu görev zaten çalışıyor.',
  'Wait until the task has stopped': 'Önce görevin durmasını bekle.',
  'Wait until the task has finished': 'Önce görevin bitmesini bekle.',
  'Stop the task before changing the provider': 'Sağlayıcıyı değiştirmek için önce görevi durdur.',
  'This task has fixed settings': 'Bu görevin ayarları değiştirilemez.',
  'This task cannot be copied': 'Bu görev dallandırılamaz.',
  'Cannot archive running thread': 'Çalışan görev arşivlenemez. Önce durdur.',
  'Cannot run turn on archived thread': 'Görev arşivde. Önce geri al.',
  'Pipeline controls this workspace': 'Bu görevi bir pipeline yönetiyor.',
  'Thread not found': 'Görev bulunamadı.',
  'Project not found': 'Proje bulunamadı.',
  'Project unavailable': 'Proje bulunamadı veya kaldırıldı.',
  'Unknown project': 'Proje bulunamadı veya kaldırıldı.',
  'Workspace unavailable': 'Görevin klasörü bulunamadı.',
  'Project rootPath does not exist': 'Bu klasör bulunamadı.',
  'Project already exists for path': 'Bu klasör zaten ekli.',
  'Review project configuration before running a provider':
    'Projenin ayar dosyaları değişmiş. Mesajı yeniden gönder ve açılan pencerede dosyaları onayla.',
  'Configuration changed': 'Projenin ayar dosyaları bu sırada değişti. Yeniden dene.',
  'Configuration changed. Reload before saving.':
    'Dosya bu sırada değişti. Sayfayı yenileyip tekrar kaydet.',
  'Rules changed. Reload before saving.':
    'Kurallar bu sırada değişti. Sayfayı yenileyip tekrar kaydet.',
  'File changed. Reload before saving.':
    'Dosya bu sırada değişti. Sayfayı yenileyip tekrar kaydet.',
  'Memory changed. Reload before saving.':
    'Hafıza bu sırada değişti. Sayfayı yenileyip tekrar kaydet.',
  'Files changed. Refresh the diff.': 'Dosyalar bu sırada değişti. Değişiklikleri yenile.',
  'Refresh before reverting': 'Dosyalar bu sırada değişti. Değişiklikleri yenile.',
  'Worktree changed after snapshot': 'Dosyalar bu sırada değişti. Değişiklikleri yenile.',
  'Invalid project configuration: {name}': 'Ayar dosyası okunamadı: {name}',
  'Invalid permission rule in {name}': 'İzin kuralı okunamadı: {name}',
  'Invalid MCP configuration: {name}': 'MCP dosyası okunamadı: {name}',
  '{name} contains comments. Edit it by hand.':
    '{name} dosyasında yorum satırları var. Elle düzenle.',
  'Antigravity cannot work read-only': 'Gemini yalnızca okuma modunda çalışamaz.',
  'Antigravity ACP cannot guarantee read-only mode': 'Gemini yalnızca okuma modunda çalışamaz.',
  'A team needs a task with its own worktree':
    'Ekip için ayrı kopyada çalışan bir görev gerekir. Projede Git’i başlat.',
  'Worktree required': 'Bu işlem yalnızca ayrı kopyada çalışan görevlerde yapılabilir.',
  'This work is already being tested': 'Bu iş zaten sınanıyor.',
  'Unknown result': 'Bu sonuç kartta artık yok.',
  'No check has passed yet': 'Henüz geçen bir kontrol yok, söküm neyle ölçülecek belli değil.',
  'There is no code to take apart':
    'Sökülecek kod yok. Test, belge ve yorum değişiklikleri sayılmaz.',
  'Wait until the teardown has finished': 'Söküm testi sürüyor. Bitmesini bekle veya durdur.',
  'This task has not changed any file':
    'Bu görev hiçbir dosyayı değiştirmedi, kanıtlanacak bir şey yok.',
  'Active worktree required': 'Bu işlem yalnızca ayrı kopyada çalışan görevlerde yapılabilir.',
  'This thread is read-only': 'Bu görev yalnızca okuma modunda.',
  'This task may not change files': 'Bu görev dosya değiştiremez.',
  'Keep demo and live work separate': 'Deneme sağlayıcısı gerçek modellerle birlikte kullanılamaz.',
  'Keep demo and live tasks separate':
    'Deneme sağlayıcısı gerçek modellerle birlikte kullanılamaz.',
  'Use a separate branch instead of main or master':
    'main ve master dallarına yazılmaz. Başka bir dal adı seç.',
  'The branch {name} already exists': '{name} dalı zaten var. Başka bir ad seç.',
  'The branch {name} is open in another folder': '{name} dalı başka bir klasörde açık.',
  'Invalid branch': 'Dal adı geçersiz.',
  'This project has no remote repository': 'Projenin uzak deposu yok.',
  'The remote has no page for pull requests':
    'Uzak deponun pull request sayfası bulunamadı. Pull request’i tarayıcıdan aç.',
  'The project is not on a branch': 'Proje bir dalda değil. Önce bir dala geç.',
  'No changes': 'Kaydedilecek değişiklik yok.',
  'No changes to integrate': 'Birleştirilecek değişiklik yok.',
  'Unstage changes before restoring':
    'Git’te hazırlanmış (staged) dosyalar var. Geri yüklemeden önce hazırlamayı kaldır.',
  'Cannot merge snapshots. Check conflicts and Git merge-tree support.':
    'Değişiklikler çakışıyor, birleştirilemedi.',
  'Close a terminal before opening another one': 'Çok fazla terminal açık. Önce birini kapat.',
  'The terminal has ended': 'Terminal kapandı.',
  'Approval already resolved or expired': 'Bu onay artık geçerli değil.',
  'Approval expired': 'Bu onay artık geçerli değil.',
  'This schedule never runs': 'Bu zamanlama hiç çalışmaz. Tarihi kontrol et.',
  'The last run is not done yet': 'Son çalışma henüz bitmedi.',
  'Choose a task of this project': 'Bu projeden bir görev seç.',
  'Remove credentials or reserved markers from memory':
    'Metinde anahtar veya ayrılmış işaret var. Kaldırıp tekrar kaydet.',
  'Project memory exceeds 150 lines': 'Proje özeti 150 satırı geçiyor.',
  'Memory exceeds 12 KiB': 'Hafıza 12 KB sınırını geçiyor.',
  'ChatGPT session required. Run codex login': 'Codex oturumu kapalı. Ayarlar’dan giriş yap.',
  'WebSocket connection failed': 'Viber Desktop motoruna bağlanılamadı.',
  'WebSocket closed': 'Bağlantı koptu. Yeniden bağlanılıyor.',
  'Not connected to daemon': 'Bağlantı koptu. Yeniden bağlanılıyor.',
  Disconnected: 'Bağlantı koptu. Yeniden bağlanılıyor.',
  'Adapter exited without a terminal event':
    'Sağlayıcının aracı beklenmedik şekilde kapandı. Mesajı yeniden gönder.',
};
const entries = Object.entries(turkish).map(([english, text]) => {
  const source = english
    .split('{name}')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('(.+?)');
  const rest = english.includes('{name}') ? '' : '(?::.*)?';
  return { pattern: new RegExp(`^${source}${rest}$`, 's'), text };
});

export function errorText(message: string) {
  if (message === SUBSCRIPTION_UNAVAILABLE && !i18next.language?.startsWith('tr'))
    return 'Signed in, but subscription access was denied. Check your plan and billing status or choose another provider.';
  if (!i18next.language?.startsWith('tr'))
    return message === QUOTA_EXHAUSTED
      ? 'This model has no quota left. Wait until it renews or continue with another model.'
      : message;
  for (const { pattern, text } of entries) {
    const found = pattern.exec(message);
    if (found) return text.replaceAll('{name}', found[1] ?? '');
  }
  return message;
}
export const messageOf = (error: unknown) =>
  errorText(error instanceof Error ? error.message : String(error));
