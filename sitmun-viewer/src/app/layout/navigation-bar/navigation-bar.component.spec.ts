import { Location, NgOptimizedImage } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { Router, RouterModule } from '@angular/router';

import { CommonService } from '@api/services/common.service';
import { AuthenticationService } from '@auth/services/authentication.service';
import { TranslateNoOpLoader, TranslatePipe, provideTranslateLoader, provideTranslateService } from '@ngx-translate/core';
import { MenuComponent } from '@ui/components/menu/menu.component';
import { BehaviorSubject, of } from 'rxjs';
import { ErrorTrackingService } from 'src/app/services/error-tracking.service';
import { LanguageService } from 'src/app/services/language.service';

import { NavigationBarComponent } from './navigation-bar.component';
import { MessageBoxService } from '../../../util/message-box-service';

describe('NavigationBarComponent', () => {
  let component: NavigationBarComponent;
  let fixture: ComponentFixture<NavigationBarComponent>;
  let router: jest.Mocked<Router>;
  let languagesToUse$: BehaviorSubject<any[]>;

  beforeEach(async () => {
    languagesToUse$ = new BehaviorSubject<any[]>([
      { shortname: 'en', name: 'English', order: 0, enabled: true },
      { shortname: 'ca', name: 'Català', order: 1, enabled: true }
    ]);
    const routerSpy = {
      navigate: jest.fn(),
      navigateByUrl: jest.fn(),
      url: '/user/dashboard',
      events: of({} as any)
    } as Partial<Router> as Router;

    await TestBed.configureTestingModule({
      declarations: [NavigationBarComponent, MenuComponent],
      imports: [
        BrowserAnimationsModule,
        NgOptimizedImage,
        TranslatePipe,
        MatToolbarModule,
        MatMenuModule,
        MatButtonModule,
        MatIconModule,
        MatDividerModule,
        MatTooltipModule,
        MatButtonToggleModule,
        MatDialogModule,
        RouterModule
      ],
      providers: [
      provideTranslateService({
          loader: provideTranslateLoader(TranslateNoOpLoader)
        }),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Router, useValue: routerSpy },
        {
          provide: CommonService,
          useValue: {
            fetchDashboardItems: jest.fn().mockReturnValue(of({ content: [] })),
            message$: of(null)
          }
        },
        {
          provide: AuthenticationService,
          useValue: {
            getLoggedUsername: jest.fn(),
            logout: jest.fn()
          }
        },
        {
          provide: Location,
          useValue: {
            back: jest.fn(),
            forward: jest.fn()
          }
        },
        {
          provide: LanguageService,
          useValue: {
            STORED_LANGUAGE: 'language',
            languagesToUse$,
            setLanguage: jest.fn().mockReturnValue(of(null)),
            getCurrentLanguage: jest.fn().mockReturnValue('en'),
            getAvailableLanguages: jest.fn().mockReturnValue(languagesToUse$.value),
            refreshLanguagesToUse: jest.fn().mockReturnValue(of(languagesToUse$.value)),
            getLanguagesTranslatedSorted: jest.fn().mockReturnValue(of([])),
            getLanguageName: jest.fn().mockReturnValue('English'),
            getLanguageIcon: jest.fn().mockReturnValue('assets/flags/en.svg')
          }
        },
        {
          provide: ErrorTrackingService,
          useValue: {
            errors$: of([]),
            getUnreviewedCount: jest.fn().mockReturnValue(0)
          }
        },
        {
          provide: MatDialog,
          useValue: {
            open: jest.fn()
          }
        },
        { provide: MessageBoxService, useValue: { confirm: jest.fn() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(NavigationBarComponent);
    component = fixture.componentInstance;
    router = TestBed.inject(Router) as jest.Mocked<Router>;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should return correct toolbar class for login route', () => {
    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/auth/login'),
      configurable: true
    });
    const className = component.getToolbarClass();
    expect(className).toBe('login');
  });

  it('should return correct toolbar class for map route', () => {
    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/user/map/123'),
      configurable: true
    });
    const className = component.getToolbarClass();
    expect(className).toBe('pet');
  });

  it('should return empty string for default route', () => {
    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/user/dashboard'),
      configurable: true
    });
    const className = component.getToolbarClass();
    expect(className).toBe('');
  });

  it('should check if connected correctly', () => {
    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/public/dashboard'),
      configurable: true
    });
    expect(component.isConnected()).toBe(false);

    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/user/dashboard'),
      configurable: true
    });
    expect(component.isConnected()).toBe(true);
  });

  it('should check if on map correctly', () => {
    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/user/map/123'),
      configurable: true
    });
    expect(component.isOnMap()).toBe(true);

    Object.defineProperty(router, 'url', {
      get: jest.fn().mockReturnValue('/user/dashboard'),
      configurable: true
    });
    expect(component.isOnMap()).toBe(false);
  });

  it('refreshes language menu when languagesToUse changes', () => {
    languagesToUse$.next([
      { shortname: 'ca', name: 'Català', order: 0, enabled: true }
    ]);
    expect(component.languages.map((l) => l.shortname)).toEqual(['ca']);
  });

  describe('changeLanguage (#180)', () => {
    let messageBox: jest.Mocked<MessageBoxService>;
    let languageService: jest.Mocked<LanguageService>;

    const onRoute = (url: string) =>
      Object.defineProperty(router, 'url', {
        get: jest.fn().mockReturnValue(url),
        configurable: true
      });
    const answer = (confirmed: boolean | undefined) =>
      messageBox.confirm.mockReturnValue(of(confirmed as boolean));

    beforeEach(() => {
      messageBox = TestBed.inject(MessageBoxService) as jest.Mocked<MessageBoxService>;
      languageService = TestBed.inject(LanguageService) as jest.Mocked<LanguageService>;
      component.currentLang = 'en';
      messageBox.confirm.mockClear();
      languageService.setLanguage.mockClear();
    });

    it('on a map, confirm reloads with the new language', () => {
      onRoute('/user/map/1/2');
      answer(true);
      component.changeLanguage('ca');
      expect(messageBox.confirm).toHaveBeenCalledWith(
        'map.languageChange.title',
        'map.languageChange.message'
      );
      expect(languageService.setLanguage).toHaveBeenCalledWith('ca');
      expect(component.currentLang).toBe('ca');
    });

    it.each([false, undefined])('on a map, cancel (%s) keeps language and map', (result) => {
      onRoute('/public/map/1/2');
      answer(result);
      component.changeLanguage('ca');
      expect(messageBox.confirm).toHaveBeenCalled();
      expect(languageService.setLanguage).not.toHaveBeenCalled();
      expect(component.currentLang).toBe('en');
    });

    it('off the map, changes language without asking', () => {
      onRoute('/user/dashboard');
      component.changeLanguage('ca');
      expect(messageBox.confirm).not.toHaveBeenCalled();
      expect(languageService.setLanguage).toHaveBeenCalledWith('ca');
    });

    it('on a map, resolving the language at load does not ask', () => {
      onRoute('/user/map/1/2');
      languagesToUse$.next([{ shortname: 'ca', name: 'Català', order: 0, enabled: true }]);
      expect(messageBox.confirm).not.toHaveBeenCalled();
      expect(languageService.setLanguage).toHaveBeenCalledWith('ca');
    });

    it('picking the current language does nothing', () => {
      onRoute('/user/map/1/2');
      component.changeLanguage('en');
      expect(messageBox.confirm).not.toHaveBeenCalled();
      expect(languageService.setLanguage).not.toHaveBeenCalled();
    });
  });
});
