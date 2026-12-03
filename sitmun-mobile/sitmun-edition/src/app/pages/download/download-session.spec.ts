import { of } from 'rxjs';
import { SessionExpiredError } from 'src/app/services/login.service';

import { DownloadPage } from './download.page';

jest.mock('@ionic/angular', () => ({
  LoadingController: class {},
  ToastController: class {},
}));
jest.mock('@capacitor/filesystem', () => ({ Filesystem: {}, Directory: {} }));
jest.mock('@capacitor-community/device', () => ({ CommunityDevice: {} }));

describe('DownloadPage expired session (#195)', () => {
  it('sends the user to login with the session message when the profile request finds the session expired', async () => {
    const page = Object.create(DownloadPage.prototype) as any;
    page.app = { id: 1 };
    page.ter = { id: 2 };
    page.instancesService = { setAppTerritory: jest.fn() };
    page.authorizationService = { getProfile: jest.fn(async () => { throw new SessionExpiredError(); }) };
    page.languageService = { translateTag: jest.fn(() => of('Session expired, please log in again')) };
    page.toastController = { create: jest.fn(async () => ({ present: async () => {} })) };
    page.router = { navigate: jest.fn() };

    await page.initPage();

    expect(page.languageService.translateTag).toHaveBeenCalledWith('map.sessionExpired');
    expect(page.toastController.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Session expired, please log in again' })
    );
    expect(page.router.navigate).toHaveBeenCalledWith(['home']);
  });
});
