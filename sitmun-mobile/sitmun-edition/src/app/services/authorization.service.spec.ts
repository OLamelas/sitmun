import { TestBed } from '@angular/core/testing';

import { CapacitorHttp } from '@capacitor/core';

import { AuthorizationService } from './authorization.service';
import { InstancesService } from './instances.service';
import { LoginService, SessionExpiredError } from './login.service';

jest.mock('@capacitor/core', () => {
  const actual = jest.requireActual('@capacitor/core');
  return { ...actual, CapacitorHttp: { request: jest.fn() } };
});

describe('AuthorizationService session (#195)', () => {
  let service: AuthorizationService;
  let login: { hasValidAccessToken: jest.Mock; getAccessToken: jest.Mock; getProxyToken: jest.Mock };

  beforeEach(() => {
    login = {
      hasValidAccessToken: jest.fn().mockReturnValue(true),
      getAccessToken: jest.fn().mockReturnValue('access-jwt'),
      getProxyToken: jest.fn().mockReturnValue('')
    };
    TestBed.configureTestingModule({
      providers: [
        AuthorizationService,
        { provide: LoginService, useValue: login },
        {
          provide: InstancesService,
          useValue: {
            getInstanceUrl: jest.fn().mockResolvedValue('https://gw.example.com/backend'),
            getMiddlewareBaseUrl: jest.fn().mockResolvedValue('https://gw.example.com/middleware'),
            setAppTerritory: jest.fn()
          }
        }
      ]
    });
    service = TestBed.inject(AuthorizationService);
    (CapacitorHttp.request as jest.Mock).mockReset();
  });

  it.each([
    ['applications', (s: AuthorizationService) => s.getApplications()],
    ['territories', (s: AuthorizationService) => s.getTerritoriesByApp(1)],
    ['profile', (s: AuthorizationService) => s.getProfile(1, 2)]
  ])('rejects %s with SessionExpiredError without calling the backend when the access token has expired', async (_name, call) => {
    login.hasValidAccessToken.mockReturnValue(false);

    await expect(call(service)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(CapacitorHttp.request).not.toHaveBeenCalled();
  });

  it('rejects with SessionExpiredError when the backend answers 401', async () => {
    (CapacitorHttp.request as jest.Mock).mockResolvedValue({ status: 401, data: {}, headers: {}, url: '' });

    await expect(service.getProfile(1, 2)).rejects.toBeInstanceOf(SessionExpiredError);
  });

  it('sends the request with the access token while it is valid', async () => {
    (CapacitorHttp.request as jest.Mock).mockResolvedValue({ status: 200, data: { trees: [] }, headers: {}, url: '' });

    await expect(service.getProfile(1, 2)).resolves.toEqual({ trees: [] });
    expect(CapacitorHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer access-jwt' }) })
    );
  });
});
