import { Suspense, lazy, useState, type ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ApiError, session, whenSessionExpires } from './lib/api';
import { upcomingItems } from './lib/nav';
import { AppShell } from './components/AppShell';
import { LoginScreen } from './screens/LoginScreen';
import { ComingSoonScreen } from './screens/ComingSoonScreen';

/**
 * Tela carregada sob demanda. Depois de um deploy, a aba aberta pode pedir um
 * arquivo da versão anterior que já não existe: recarrega uma vez e pega a nova.
 * (Mesmo truque do Soul ERP.)
 */
function screen<M, C extends ComponentType<any>>(load: () => Promise<M>, pick: (m: M) => C) {
  return lazy(async () => {
    try {
      const m = await load();
      sessionStorage.removeItem('mercearia.reloaded');
      return { default: pick(m) };
    } catch (e) {
      if (!sessionStorage.getItem('mercearia.reloaded')) {
        sessionStorage.setItem('mercearia.reloaded', '1');
        window.location.reload();
        return new Promise<never>(() => undefined);
      }
      throw e;
    }
  });
}

const StoresScreen = screen(() => import('./screens/settings/StoresScreen'), (m) => m.StoresScreen);
const UsersScreen = screen(() => import('./screens/settings/UsersScreen'), (m) => m.UsersScreen);
const FiscalSettingsScreen = screen(() => import('./screens/settings/FiscalSettingsScreen'), (m) => m.FiscalSettingsScreen);
const StorefrontScreen = screen(() => import('./screens/storefront/StorefrontScreen'), (m) => m.StorefrontScreen);
const OnlinePaymentScreen = screen(() => import('./screens/settings/OnlinePaymentScreen'), (m) => m.OnlinePaymentScreen);
const ClubScreen = screen(() => import('./screens/settings/ClubScreens'), (m) => m.ClubScreen);
const CategoriesScreen = screen(() => import('./screens/settings/ClubScreens'), (m) => m.CategoriesScreen);
const FiscalScreen = screen(() => import('./screens/fiscal/FiscalScreen'), (m) => m.FiscalScreen);
const DashboardScreen = screen(() => import('./screens/management/ManagementScreens'), (m) => m.DashboardScreen);
const GoalsScreen = screen(() => import('./screens/management/ManagementScreens'), (m) => m.GoalsScreen);
const TvScreensScreen = screen(() => import('./screens/management/ManagementScreens'), (m) => m.TvScreensScreen);
const TvPage = screen(() => import('./screens/management/TvPage'), (m) => m.TvPage);
const CustomerApp = screen(() => import('./shop/CustomerApp'), (m) => m.CustomerApp);
const MenuPage = screen(() => import('./shop/MenuPage'), (m) => m.MenuPage);
const KitchenBoard = screen(() => import('./screens/orders/KitchenBoard'), (m) => m.KitchenBoard);
const PickupPage = screen(() => import('./shop/PickupPage'), (m) => m.PickupPage);
const GrowthScreen = screen(() => import('./screens/growth/GrowthScreen'), (m) => m.GrowthScreen);
const CampaignsScreen = screen(() => import('./screens/growth/CampaignsScreen'), (m) => m.CampaignsScreen);
const StockIntelScreen = screen(() => import('./screens/purchasing/StockIntelScreen'), (m) => m.StockIntelScreen);
const SuppliersScreen = screen(() => import('./screens/purchasing/PurchasingScreens'), (m) => m.SuppliersScreen);
const PurchaseOrdersScreen = screen(() => import('./screens/purchasing/PurchasingScreens'), (m) => m.PurchaseOrdersScreen);
const DeliveriesScreen = screen(() => import('./screens/delivery/DeliveryScreens'), (m) => m.DeliveriesScreen);
const DeliverySettingsScreen = screen(() => import('./screens/delivery/DeliveryScreens'), (m) => m.DeliverySettingsScreen);
const AssistantScreen = screen(() => import('./screens/assistant/AssistantScreen'), (m) => m.AssistantScreen);
const GameScreen = screen(() => import('./screens/game/GameScreen'), (m) => m.GameScreen);
const PartnersScreen = screen(() => import('./screens/partners/PartnersScreens'), (m) => m.PartnersScreen);
const KitsScreen = screen(() => import('./screens/partners/PartnersScreens'), (m) => m.KitsScreen);
const Storefront = screen(() => import('./shop/Storefront'), (m) => m.Storefront);
const PartnerPage = screen(() => import('./shop/PartnerPage'), (m) => m.PartnerPage);
const CourierPage = screen(() => import('./shop/CourierPage'), (m) => m.CourierPage);
const AppLinksScreen = screen(() => import('./screens/shop/AppLinksScreen'), (m) => m.AppLinksScreen);
const PdvScreen = screen(() => import('./screens/pdv/PdvScreen'), (m) => m.PdvScreen);
const SalesScreen = screen(() => import('./screens/sales/SalesScreen'), (m) => m.SalesScreen);
const SaleScreen = screen(() => import('./screens/sales/SalesScreen'), (m) => m.SaleScreen);
const CashScreen = screen(() => import('./screens/cash/CashScreen'), (m) => m.CashScreen);
const ProductsScreen = screen(() => import('./screens/products/ProductsScreen'), (m) => m.ProductsScreen);
const ExpiringScreen = screen(() => import('./screens/kitchen/KitchenScreens'), (m) => m.ExpiringScreen);
const CountScreen = screen(() => import('./screens/kitchen/KitchenScreens'), (m) => m.CountScreen);
const LossesScreen = screen(() => import('./screens/kitchen/KitchenScreens'), (m) => m.LossesScreen);
const CustomersScreen = screen(() => import('./screens/customers/CustomersScreens'), (m) => m.CustomersScreen);
const CustomerScreen = screen(() => import('./screens/customers/CustomersScreens'), (m) => m.CustomerScreen);
const PayablesScreen = screen(() => import('./screens/finance/PayablesScreen'), (m) => m.PayablesScreen);
const ReceivablesScreen = screen(() => import('./screens/finance/ReceivablesScreen'), (m) => m.ReceivablesScreen);
const DreScreen = screen(() => import('./screens/finance/DreScreen'), (m) => m.DreScreen);
const CashflowScreen = screen(() => import('./screens/finance/CashflowScreen'), (m) => m.CashflowScreen);
const ChartScreen = screen(() => import('./screens/finance/ChartScreen'), (m) => m.ChartScreen);
const AccountsScreen = screen(() => import('./screens/finance/AccountsScreen'), (m) => m.AccountsScreen);
const ReconcileScreen = screen(() => import('./screens/finance/ReconcileScreen'), (m) => m.ReconcileScreen);
const BudgetScreen = screen(() => import('./screens/finance/BudgetScreen'), (m) => m.BudgetScreen);
const CommissionScreen = screen(() => import('./screens/hr/CommissionScreen'), (m) => m.CommissionScreen);
const AuditScreen = screen(() => import('./screens/admin/AuditScreen'), (m) => m.AuditScreen);
const ImportScreen = screen(() => import('./screens/admin/ImportScreen'), (m) => m.ImportScreen);
const BroadcastScreen = screen(() => import('./screens/broadcast/BroadcastScreen'), (m) => m.BroadcastScreen);
const IfoodScreen = screen(() => import('./screens/ifood/IfoodScreen'), (m) => m.IfoodScreen);
const TrafficScreen = screen(() => import('./screens/traffic/TrafficScreen'), (m) => m.TrafficScreen);
const RecoveryScreen = screen(() => import('./screens/settings/RecoveryScreen'), (m) => m.RecoveryScreen);
const SupportScreen = screen(() => import('./screens/support/SupportScreen'), (m) => m.SupportScreen);
const SetupScreen = screen(() => import('./screens/setup/SetupScreen'), (m) => m.SetupScreen);
const MyPasswordScreen = screen(() => import('./screens/ChangePasswordScreen'), (m) => function MinhaSenha() { return <m.ChangePasswordScreen onDone={() => undefined} />; });
const DealPage = screen(() => import('./screens/funnel/DealPage'), (m) => m.DealPage);
const FunnelScreen = screen(() => import('./screens/funnel/FunnelScreen'), (m) => m.FunnelScreen);
const ModulesScreen = screen(() => import('./screens/settings/ModulesScreen'), (m) => m.ModulesScreen);
const IntegrationsScreen = screen(() => import('./screens/settings/IntegrationsScreen'), (m) => m.IntegrationsScreen);
const HelpScreen = screen(() => import('./screens/help/HelpScreen'), (m) => m.HelpScreen);
const EmployeesScreen = screen(() => import('./screens/hr/EmployeesScreen'), (m) => m.EmployeesScreen);
const ClockScreen = screen(() => import('./screens/hr/ClockScreen'), (m) => m.ClockScreen);
const PunchScreen = screen(() => import('./screens/hr/ClockScreen'), (m) => m.PunchScreen);
const ReportScreen = screen(() => import('./screens/finance/ReportScreen'), (m) => m.ReportScreen);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Sem permissão ou sem sessão, tentar de novo não muda nada.
      retry: (count, error) => !(error instanceof ApiError && [401, 403, 404].includes(error.status)) && count < 2,
    },
  },
});

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(session.token()));
  whenSessionExpires(() => setSignedIn(false));

  const signOut = () => {
    session.clear();
    queryClient.clear();
    setSignedIn(false);
  };

  // Tela da TV: abre sem login, só com o token do link.
  const tvToken = window.location.pathname.match(/^\/tv\/([\w-]+)\/?$/)?.[1];
  if (tvToken) {
    return (
      <Suspense fallback={null}>
        <TvPage token={tvToken} />
      </Suspense>
    );
  }

  // App do cliente e cardápio: públicos, com sessão própria (nada da equipe).
  const path = window.location.pathname;
  if (path === '/app' || path.startsWith('/app/')) {
    return (
      <Suspense fallback={null}>
        <CustomerApp />
      </Suspense>
    );
  }
  if (path === '/loja' || path.startsWith('/loja/')) {
    return (
      <Suspense fallback={null}>
        <Storefront />
      </Suspense>
    );
  }
  const partner = path.match(/^\/parceiro\/([a-f0-9]{32})\/?$/);
  if (partner) {
    return (
      <Suspense fallback={null}>
        <PartnerPage token={partner[1]!} />
      </Suspense>
    );
  }
  const courier = path.match(/^\/entregador\/([a-f0-9]{32})\/?$/);
  if (courier) {
    return (
      <Suspense fallback={null}>
        <CourierPage token={courier[1]!} />
      </Suspense>
    );
  }
  if (path === '/retirada' || path === '/retirada/') {
    return (
      <Suspense fallback={null}>
        <PickupPage />
      </Suspense>
    );
  }
  if (path === '/cardapio' || path === '/cardapio/') {
    return (
      <Suspense fallback={null}>
        <MenuPage />
      </Suspense>
    );
  }

  if (!signedIn) return <LoginScreen onSignedIn={() => setSignedIn(true)} />;

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell onSignOut={signOut} />}>
            <Route index element={<DashboardScreen />} />
            <Route path="metas" element={<GoalsScreen />} />
            <Route path="resumo" element={<ReportScreen />} />
            <Route path="vender" element={<PdvScreen />} />
            <Route path="vendas" element={<SalesScreen />} />
            <Route path="vendas/:id" element={<SaleScreen />} />
            <Route path="caixa" element={<CashScreen />} />
            <Route path="app-cardapio" element={<AppLinksScreen />} />
            <Route path="preparo" element={<KitchenBoard />} />
            <Route path="recompra" element={<GrowthScreen />} />
            <Route path="campanhas" element={<CampaignsScreen />} />
            <Route path="assistente" element={<AssistantScreen />} />
            <Route path="whatsapp" element={<ParaOFunil />} />
            <Route path="funil" element={<FunnelScreen />} />
            <Route path="funil/card/:id" element={<DealPage />} />
            <Route path="jogo-estilingue" element={<GameScreen />} />
            <Route path="parceiros" element={<PartnersScreen />} />
            <Route path="kits" element={<KitsScreen />} />
            <Route path="inteligencia-estoque" element={<StockIntelScreen />} />
            <Route path="compras" element={<PurchaseOrdersScreen />} />
            <Route path="fornecedores" element={<SuppliersScreen />} />
            <Route path="entregas" element={<DeliveriesScreen />} />
            <Route path="configuracoes/entrega" element={<DeliverySettingsScreen />} />
            <Route path="pagamento-online" element={<OnlinePaymentScreen />} />
            <Route path="loja-online" element={<StorefrontScreen />} />
            <Route path="produtos" element={<ProductsScreen />} />
            <Route path="estoque" element={<ProductsScreen key="estoque" stockView />} />
            <Route path="validades" element={<ExpiringScreen />} />
            <Route path="insumos/contagem" element={<CountScreen />} />
            <Route path="insumos/perdas" element={<LossesScreen />} />
            <Route path="clientes" element={<CustomersScreen />} />
            <Route path="clientes/:id" element={<CustomerScreen />} />
            <Route path="pagar" element={<PayablesScreen />} />
            <Route path="receber" element={<ReceivablesScreen />} />
            <Route path="plano-de-contas" element={<ChartScreen />} />
            <Route path="contas" element={<AccountsScreen />} />
            <Route path="conciliacao" element={<ReconcileScreen />} />
            <Route path="orcamento" element={<BudgetScreen />} />
            <Route path="comissoes" element={<CommissionScreen />} />
            <Route path="disparos" element={<BroadcastScreen />} />
            <Route path="configuracoes/auditoria" element={<AuditScreen />} />
            <Route path="configuracoes/importar" element={<ImportScreen />} />
            <Route path="ajuda" element={<HelpScreen />} />
            <Route path="configuracoes/implantacao" element={<SetupScreen />} />
            <Route path="suporte" element={<SupportScreen />} />
            <Route path="minha-senha" element={<MyPasswordScreen />} />
            <Route path="configuracoes/modulos" element={<ModulesScreen />} />
            <Route path="configuracoes/integracoes" element={<IntegrationsScreen />} />
            <Route path="configuracoes/recuperacao" element={<RecoveryScreen />} />
            <Route path="cameras" element={<TrafficScreen />} />
            <Route path="marketplaces" element={<IfoodScreen />} />
            <Route path="funcionarios" element={<EmployeesScreen />} />
            <Route path="ponto" element={<ClockScreen />} />
            <Route path="bater-ponto" element={<PunchScreen />} />
            <Route path="dre" element={<DreScreen />} />
            <Route path="fluxo" element={<CashflowScreen />} />
            <Route path="fiscal" element={<FiscalScreen />} />
            <Route path="configuracoes/lojas" element={<StoresScreen />} />
            <Route path="configuracoes/usuarios" element={<UsersScreen />} />
            <Route path="configuracoes/clube" element={<ClubScreen />} />
            <Route path="configuracoes/categorias" element={<CategoriesScreen />} />
            <Route path="configuracoes/tv" element={<TvScreensScreen />} />
            <Route path="configuracoes/fiscal" element={<FiscalSettingsScreen />} />
            {upcomingItems().map((item) => (
              <Route key={item.path} path={item.path.slice(1)} element={<ComingSoonScreen item={item} />} />
            ))}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

/** A antiga tela "WhatsApp com IA" agora é a aba Conversas do Funil (links antigos, com ?c=, continuam valendo). */
function ParaOFunil() {
  const c = new URLSearchParams(window.location.search).get('c');
  return <Navigate replace to={`/funil?aba=conversas${c ? `&c=${encodeURIComponent(c)}` : ''}`} />;
}
