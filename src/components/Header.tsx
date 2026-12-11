import React, { useState } from 'react';
import {
  BarChart3,
  User as UserIcon,
  LogOut,
  Menu,
  X,
  Sparkles,
  Compass,
  Trophy,
  ShieldCheck,
  FileSpreadsheet,
  Palette,
  Smile,
  Moon,
  Sun,
  ShoppingBag,
  Award
} from 'lucide-react';
import { User, Language, AvatarConfig } from '../types';
import { translations } from '../i18n/translations';
import { isUserAdmin, api } from '../services/api';
import { TicDescomplicaLogo } from './TicDescomplicaLogo';
import { CartoonAvatar } from './avatar/CartoonAvatar';
import { AvatarCreatorModal } from './avatar/AvatarCreatorModal';
import { getDefaultAvatar } from '../utils/avatarUtils';
import { getStudentFirstAndLastName } from '../utils/studentCredentials';

interface HeaderProps {
  user: User | null;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  activeView: string;
  onNavigate: (view: string) => void;
  onOpenAuth: () => void;
  onOpenLeaderboard: () => void;
  onOpenAdmin?: () => void;
  onLogout: () => void;
  onUpdateUser?: (user: User) => void;
  isNightMode?: boolean;
  onToggleNightMode?: () => void;
  onOpenShop?: () => void;
  onOpenCertificate?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  user,
  language,
  onLanguageChange,
  activeView,
  onNavigate,
  onOpenAuth,
  onOpenLeaderboard,
  onOpenAdmin,
  onLogout,
  onUpdateUser,
  isNightMode = false,
  onToggleNightMode,
  onOpenShop,
  onOpenCertificate,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [langDropdownOpen, setLangDropdownOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);

  const isAdmin = user ? isUserAdmin(user.email, user.role) : false;

  const handleSaveAvatar = async (newAvatar: AvatarConfig, newNickname?: string) => {
    if (!user) return;
    try {
      let updatedUser = { ...user, avatar: newAvatar };
      await api.updateUserAvatar(user.id, newAvatar);

      if (newNickname && newNickname.trim() && newNickname.trim() !== user.nickname) {
        const res = await api.updateNickname(newNickname.trim());
        if (res?.success) {
          updatedUser = {
            ...updatedUser,
            nickname: res.nickname,
            publicId: res.nickname,
          };
        }
      }

      onUpdateUser?.(updatedUser);
    } catch (e: any) {
      console.error('Failed to update avatar or nickname:', e);
      throw e;
    }
  };

  const t = translations[language];

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200 shrink-0 shadow-2xs">
      {/* Skip to Main Content Link (WCAG 2.2 AA) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:bg-indigo-600 focus:text-white focus:rounded-xl focus:shadow-lg focus:font-bold focus:text-xs focus:ring-2 focus:ring-white"
      >
        {language === 'pt' ? 'Saltar para o conteúdo principal' : 'Skip to main content'}
      </a>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Brand logo & Platform Name: TIC 5 — Descomplica! */}
          <div className="flex items-center gap-6 lg:gap-8">
            <div
              className="flex items-center cursor-pointer select-none group transition-transform hover:scale-[1.02]"
              onClick={() => onNavigate('dashboard')}
            >
              <TicDescomplicaLogo size="responsive" />
            </div>

            <div className="hidden lg:block h-6 w-px bg-slate-200" />

            {/* Desktop Navigation */}
            <nav className="hidden lg:flex items-center gap-5">
              {/* Home */}
              <button
                onClick={() => onNavigate('dashboard')}
                className={`py-5 text-sm font-semibold transition-colors border-b-2 flex items-center gap-2 cursor-pointer ${
                  activeView === 'dashboard'
                    ? 'text-indigo-600 border-indigo-600'
                    : 'text-slate-600 hover:text-slate-900 border-transparent'
                }`}
              >
                <Compass className="w-4 h-4" />
                <span>{t.navHome}</span>
              </button>

              {/* Progress & Badges - only visible when logged in and not teacher/admin */}
              {user && !isAdmin && (
                <button
                  onClick={() => onNavigate('progress')}
                  className={`py-5 text-sm font-semibold transition-colors border-b-2 flex items-center gap-2 cursor-pointer ${
                    activeView === 'progress'
                      ? 'text-indigo-600 border-indigo-600'
                      : 'text-slate-600 hover:text-slate-900 border-transparent'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 text-amber-500" />
                  <span>{t.navProgress}</span>
                </button>
              )}

              {/* Ranking das Turmas - only visible when logged in */}
              {user && (
                <button
                  onClick={onOpenLeaderboard}
                  className="py-5 text-sm font-extrabold text-amber-700 hover:text-amber-900 transition-colors border-b-2 border-transparent flex items-center gap-2 cursor-pointer bg-amber-50/60 hover:bg-amber-100/80 px-3 my-2.5 rounded-xl border border-amber-200/80"
                >
                  <Trophy className="w-4 h-4 text-amber-500 animate-pulse" />
                  <span>{language === 'pt' ? '🏆 Ranking Turmas' : '🏆 Class Ranking'}</span>
                </button>
              )}

              {/* Teacher / Admin Reserved Area */}
              {isAdmin && onOpenAdmin && (
                <button
                  onClick={onOpenAdmin}
                  className="py-5 text-sm font-extrabold text-indigo-950 hover:text-indigo-900 transition-colors flex items-center gap-2 cursor-pointer bg-linear-to-r from-amber-100 to-amber-200/90 hover:from-amber-200 hover:to-amber-300 px-3.5 my-2.5 rounded-xl border border-amber-300 shadow-2xs"
                >
                  <ShieldCheck className="w-4 h-4 text-indigo-800" />
                  <span>{language === 'pt' ? 'Área do Professor' : 'Teacher Portal'}</span>
                </button>
              )}
            </nav>
          </div>

          {/* Right Controls: Points, Language, User Menu */}
          <div className="flex items-center gap-2 sm:gap-3 lg:gap-4">

            {/* Student Points Pill */}
            {user && !isAdmin && (
              <div
                onClick={() => onNavigate('progress')}
                className="cursor-pointer flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-900 text-xs sm:text-sm font-bold shadow-2xs hover:bg-amber-100/80 transition-colors"
                title={t.pointsEarned}
              >
                <Sparkles className="w-4 h-4 text-amber-500 fill-amber-400" />
                <span>{user.points}</span>
                <span className="font-semibold text-amber-700/80">XP</span>
              </div>
            )}

            {/* Modo Noite de Estudo (Ergonomia Visual) */}
            <button
              type="button"
              onClick={onToggleNightMode}
              className={`p-2 rounded-full border text-xs sm:text-sm font-semibold cursor-pointer transition-colors flex items-center justify-center ${
                isNightMode
                  ? 'bg-amber-400/20 border-amber-400 text-amber-300 hover:bg-amber-400/30'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
              }`}
              title={
                isNightMode
                  ? (language === 'pt' ? 'Modo Normal (Luz de Dia)' : 'Day Light Mode')
                  : (language === 'pt' ? 'Modo Noite de Estudo (Protege a tua visão)' : 'Night Study Mode')
              }
            >
              {isNightMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-indigo-600" />}
            </button>

            {/* XP Shop Button (Quick Access for Students) */}
            {user && !isAdmin && onOpenShop && (
              <button
                type="button"
                onClick={onOpenShop}
                className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-linear-to-r from-indigo-50 to-purple-50 hover:from-indigo-100 hover:to-purple-100 border border-indigo-200/80 text-indigo-900 text-xs font-bold cursor-pointer transition-colors shadow-2xs"
                title={language === 'pt' ? 'Loja de Acessórios XP' : 'XP Accessories Shop'}
              >
                <span>🛍️</span>
                <span>{language === 'pt' ? 'Loja XP' : 'Shop'}</span>
              </button>
            )}

            {/* Language Selector Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setLangDropdownOpen(!langDropdownOpen)}
                className="flex items-center gap-2 bg-slate-100 px-3 py-1.5 rounded-full text-xs sm:text-sm font-semibold cursor-pointer border border-slate-200 hover:bg-slate-200/60 transition-colors"
                aria-label="Selecionar Idioma"
              >
                <span>{language === 'pt' ? '🇵🇹' : '🇬🇧'}</span>
                <span className="text-slate-700">{language === 'pt' ? 'PT-PT' : 'EN'}</span>
              </button>

              {langDropdownOpen && (
                <div className="absolute right-0 mt-2 w-48 rounded-2xl bg-white shadow-lg border border-slate-200 py-1.5 z-50 animate-in fade-in zoom-in-95">
                  <button
                    onClick={() => {
                      onLanguageChange('pt');
                      setLangDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-2 text-xs sm:text-sm flex items-center gap-2.5 hover:bg-slate-50 transition-colors ${
                      language === 'pt' ? 'text-indigo-600 font-bold bg-indigo-50/50' : 'text-slate-700'
                    }`}
                  >
                    <span>🇵🇹</span>
                    <span>Português (PT-PT)</span>
                  </button>
                  <button
                    onClick={() => {
                      onLanguageChange('en');
                      setLangDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-2 text-xs sm:text-sm flex items-center gap-2.5 hover:bg-slate-50 transition-colors ${
                      language === 'en' ? 'text-indigo-600 font-bold bg-indigo-50/50' : 'text-slate-700'
                    }`}
                  >
                    <span>🇬🇧</span>
                    <span>English</span>
                  </button>
                </div>
              )}
            </div>

            {/* Auth / Profile Area */}
            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                  className="flex items-center gap-3 cursor-pointer group"
                >
                  <div className="text-right hidden sm:block">
                    <p className="text-[10px] font-bold uppercase tracking-widest leading-tight text-slate-400">
                      {isAdmin ? (language === 'pt' ? 'Professora' : 'Teacher') : (language === 'pt' ? 'Estudante' : 'Student')}
                    </p>
                    <p className="text-sm font-bold text-slate-900 group-hover:text-indigo-600 transition-colors truncate max-w-[140px]">
                      {isAdmin ? user.name : getStudentFirstAndLastName(user)}
                    </p>
                  </div>
                  {isAdmin ? (
                    <div className="w-10 h-10 rounded-full border-2 border-white shadow-sm flex items-center justify-center font-bold text-sm bg-amber-100 text-amber-900 ring-2 ring-amber-300">
                      {user.name
                        .split(' ')
                        .map((n) => n[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase()}
                    </div>
                  ) : (
                    <div className="w-10 h-10 rounded-2xl overflow-hidden ring-2 ring-indigo-200 shadow-sm shrink-0 bg-white">
                      <CartoonAvatar
                        config={user.avatar || getDefaultAvatar(user.publicId || user.name)}
                        size={40}
                      />
                    </div>
                  )}
                </button>

                {userDropdownOpen && (
                  <div className="absolute right-0 mt-2 w-68 rounded-2xl bg-white shadow-xl border border-slate-200 py-2 z-50 animate-in fade-in">
                    <div className="px-4 py-2.5 border-b border-slate-100">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-600">
                          {isAdmin ? (language === 'pt' ? '🔐 Professora • Administrador' : '🔐 Teacher • Admin') : t.studentAccount}
                        </span>
                        {user.turma && !isAdmin && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {user.turma}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-slate-900 truncate">{isAdmin ? user.name : getStudentFirstAndLastName(user)}</p>
                      {isAdmin && <p className="text-xs text-slate-500 truncate">{user.email}</p>}
                      {!isAdmin && (user.nickname || user.publicId) && (
                        <div className="mt-2 p-2 rounded-xl bg-indigo-50/70 border border-indigo-200/80">
                          <p className="text-[10px] text-indigo-600 font-bold uppercase tracking-wider">{language === 'pt' ? '🏷️ Nickname no Ranking' : '🏷️ Ranking Nickname'}</p>
                          <p className="text-xs font-black text-indigo-950 font-mono">{user.nickname || user.publicId}</p>
                        </div>
                      )}
                    </div>

                    {!isAdmin && (
                      <div className="p-2 border-b border-slate-100 bg-purple-50/60 space-y-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setUserDropdownOpen(false);
                            setIsAvatarModalOpen(true);
                          }}
                          className="w-full py-2 px-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                        >
                          <Palette className="w-3.5 h-3.5" />
                          <span>{language === 'pt' ? '🎨 Cartoon & Nickname' : '🎨 Cartoon & Nickname'}</span>
                        </button>

                        {onOpenShop && (
                          <button
                            type="button"
                            onClick={() => {
                              setUserDropdownOpen(false);
                              onOpenShop();
                            }}
                            className="w-full py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            <span>{language === 'pt' ? '🛍️ Loja de Acessórios XP' : '🛍️ XP Accessories Shop'}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {isAdmin && onOpenAdmin && (
                      <button
                        onClick={() => {
                          setUserDropdownOpen(false);
                          onOpenAdmin();
                        }}
                        className="w-full text-left px-4 py-2 text-xs sm:text-sm text-indigo-950 bg-amber-50 hover:bg-amber-100 flex items-center gap-2 font-bold cursor-pointer border-b border-amber-200/80"
                      >
                        <ShieldCheck className="w-4 h-4 text-indigo-800" />
                        <span>{language === 'pt' ? 'Área do Professor' : 'Teacher Portal'}</span>
                      </button>
                    )}

                    {!isAdmin && onOpenCertificate && (
                      <button
                        onClick={() => {
                          setUserDropdownOpen(false);
                          onOpenCertificate();
                        }}
                        className="w-full text-left px-4 py-2 text-xs sm:text-sm text-amber-900 bg-amber-50/80 hover:bg-amber-100/90 flex items-center gap-2 font-bold cursor-pointer border-b border-amber-200/80"
                      >
                        <Award className="w-4 h-4 text-amber-600" />
                        <span>{language === 'pt' ? '📜 Diploma Ciber-Herói' : '📜 Cyber-Hero Diploma'}</span>
                      </button>
                    )}

                    {!isAdmin && (
                      <button
                        onClick={() => {
                          setUserDropdownOpen(false);
                          onNavigate('progress');
                        }}
                        className="w-full text-left px-4 py-2 text-xs sm:text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2 font-medium cursor-pointer"
                      >
                        <BarChart3 className="w-4 h-4 text-indigo-600" />
                        <span>{t.navProgress}</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onLogout();
                      }}
                      className="w-full text-left px-4 py-2 text-xs sm:text-sm text-rose-600 hover:bg-rose-50 flex items-center gap-2 font-medium cursor-pointer"
                    >
                      <LogOut className="w-4 h-4 text-rose-500" />
                      <span>{t.navLogout}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={onOpenAuth}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <UserIcon className="w-4 h-4" />
                <span>{t.navLogin}</span>
              </button>
            )}

            {/* Mobile Menu Toggle */}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              aria-label="Abrir menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-slate-200 bg-white px-4 pt-2 pb-4 space-y-2 shadow-md animate-in slide-in-from-top duration-150 max-h-[80vh] overflow-y-auto">

          <button
            onClick={() => {
              onNavigate('dashboard');
              setMobileMenuOpen(false);
            }}
            className={`w-full text-left px-3 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 ${
              activeView === 'dashboard' ? 'bg-indigo-50 text-indigo-700 font-bold' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Compass className="w-5 h-5 text-indigo-600" />
            <span>{t.navHome}</span>
          </button>

          {user && !isAdmin && (
            <button
              onClick={() => {
                onNavigate('progress');
                setMobileMenuOpen(false);
              }}
              className={`w-full text-left px-3 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 ${
                activeView === 'progress' ? 'bg-indigo-50 text-indigo-700 font-bold' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <BarChart3 className="w-5 h-5 text-amber-500" />
              <span>{t.navProgress}</span>
            </button>
          )}

          {user && (
            <button
              onClick={() => {
                onOpenLeaderboard();
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-extrabold text-amber-900 bg-amber-50 border border-amber-200 flex items-center gap-3"
            >
              <Trophy className="w-5 h-5 text-amber-500 animate-pulse" />
              <span>{language === 'pt' ? '🏆 Ranking das Turmas' : '🏆 Class Ranking'}</span>
            </button>
          )}

          {isAdmin && onOpenAdmin && (
            <button
              onClick={() => {
                onOpenAdmin();
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-black text-indigo-950 bg-amber-100 border border-amber-300 flex items-center gap-3"
            >
              <ShieldCheck className="w-5 h-5 text-indigo-800" />
              <span>{language === 'pt' ? 'Área do Professor' : 'Teacher Portal'}</span>
            </button>
          )}

          {user && !isAdmin && (
            <button
              onClick={() => {
                setIsAvatarModalOpen(true);
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-bold text-purple-900 bg-purple-50 border border-purple-200 flex items-center gap-3"
            >
              <Palette className="w-5 h-5 text-purple-600" />
              <span>{language === 'pt' ? '🎨 Personalizar Meu Cartoon' : '🎨 Customize My Cartoon'}</span>
            </button>
          )}

          {user && !isAdmin && onOpenShop && (
            <button
              onClick={() => {
                onOpenShop();
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 flex items-center gap-3"
            >
              <ShoppingBag className="w-5 h-5 text-indigo-600" />
              <span>{language === 'pt' ? '🛍️ Loja de Acessórios XP' : '🛍️ XP Accessories Shop'}</span>
            </button>
          )}

          {user && !isAdmin && onOpenCertificate && (
            <button
              onClick={() => {
                onOpenCertificate();
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-bold text-amber-900 bg-amber-50 border border-amber-200 flex items-center gap-3"
            >
              <Award className="w-5 h-5 text-amber-600" />
              <span>{language === 'pt' ? '📜 Diploma Ciber-Herói Digital' : '📜 Cyber-Hero Diploma'}</span>
            </button>
          )}

          {/* Night Mode Toggle in Mobile */}
          {onToggleNightMode && (
            <button
              onClick={() => {
                onToggleNightMode();
                setMobileMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                {isNightMode ? <Sun className="w-5 h-5 text-amber-500" /> : <Moon className="w-5 h-5 text-indigo-600" />}
                <span>{language === 'pt' ? 'Modo Noite de Estudo' : 'Study Night Mode'}</span>
              </div>
              <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${isNightMode ? 'bg-amber-400 text-amber-950' : 'bg-slate-300 text-slate-700'}`}>
                {isNightMode ? 'LIGADO' : 'DESLIGADO'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Avatar Creator Modal for Logged In Students */}
      {isAvatarModalOpen && user && (
        <AvatarCreatorModal
          isOpen={isAvatarModalOpen}
          initialAvatar={user.avatar || getDefaultAvatar(user.publicId || user.name)}
          initialNickname={user.nickname || user.publicId}
          studentRealName={user.name || user.fullName}
          onSave={handleSaveAvatar}
          onClose={() => setIsAvatarModalOpen(false)}
          language={language}
          title={language === 'pt' ? 'O Teu Avatar Cartoon & Nickname TIC 5' : 'Your TIC 5 Cartoon Avatar & Nickname'}
        />
      )}
    </header>
  );
};
