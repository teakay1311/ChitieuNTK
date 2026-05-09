import React, { createContext, useContext, useState, useEffect } from 'react';

type Language = 'vi' | 'en';

interface Translation {
  [key: string]: string | Translation;
}

const translations: Record<Language, Translation> = {
  vi: {
    common: {
      loading: 'Đang tải...',
      save: 'Lưu',
      cancel: 'Hủy',
      delete: 'Xóa',
      edit: 'Sửa',
      add: 'Thêm',
      search: 'Tìm kiếm',
      noData: 'Không có dữ liệu',
      confirm: 'Xác nhận',
      back: 'Quay lại',
      tryDemo: 'Dùng thử tài khoản Demo',
      newHere: 'Mới sử dụng?',
      createAccount: 'Tạo tài khoản',
      alreadyHaveAccount: 'Đã có tài khoản?',
      signIn: 'Đăng nhập',
      error: 'Đã xảy ra lỗi',
      success: 'Thành công',
    },
    nav: {
      dashboard: 'Tổng quan',
      reports: 'Báo cáo',
      settings: 'Cài đặt',
      logout: 'Đăng xuất',
    },
    auth: {
      loginTitle: 'Đăng nhập',
      loginSubtitle: 'Chào mừng bạn quay trở lại với hệ thống.',
      registerTitle: 'Tạo tài khoản',
      registerSubtitle: 'Bắt đầu quản lý tài chính ngay hôm nay.',
      emailLabel: 'Địa chỉ Email',
      passwordLabel: 'Mật khẩu',
      emailPlaceholder: 'name@example.com',
      passwordPlaceholder: '••••••••',
      forgotPassword: 'Quên mật khẩu?',
      signingIn: 'Đang đăng nhập...',
      creatingAccount: 'Đang tạo tài khoản...',
      invalidCredentials: 'Sai email hoặc mật khẩu.',
      emailInUse: 'Email này đã được sử dụng.',
      passwordTooShort: 'Mật khẩu phải có ít nhất 6 ký tự.',
      signupDisabled: 'Supabase đang tắt tính năng đăng ký bằng email. Hãy bật Email provider trong Supabase Auth.',
      invalidApiKey: 'Khóa Supabase trên Vercel chưa đúng. Hãy kiểm tra biến môi trường VITE_SUPABASE_ANON_KEY.',
      databaseSignupError: 'Supabase tạo tài khoản thành công nhưng lỗi khi lưu dữ liệu người dùng. Hãy kiểm tra bảng/policy trong database.',
      testCreateError: 'Không thể tạo tài khoản test.',
      error: 'Đã xảy ra lỗi. Vui lòng thử lại.',
    },
    dashboard: {
      overview: 'Tổng quan chi tiêu',
      welcome: 'Xin chào! Dưới đây là tình hình tài chính của bạn.',
      quickAdd: 'Ghi chép nhanh',
      amountLabel: 'Số tiền chi tiêu',
      amountPlaceholder: 'VD: 50k, 100k...',
      recorded: 'Ghi nhận',
      categoryLabel: 'Chọn danh mục',
      newCategory: 'Mới',
      categoryName: 'Tên...',
      dateLabel: 'Ngày chi tiêu',
      noteLabel: 'Ghi chú (Tùy chọn)',
      notePlaceholder: 'Ăn sáng, cafe, mua sắm...',
      addToBatch: 'Thêm vào danh sách',
      batchQueueTitle: 'Giao dịch chờ lưu',
      batchTotal: 'Tổng chờ lưu',
      saveBatch: 'Lưu {count} giao dịch',
      saveTransaction: 'Lưu giao dịch',
      saving: 'Đang lưu...',
      thisMonth: 'Tháng này',
      largest: 'Lớn nhất',
      transactions: 'Giao dịch',
      budgetTitle: 'Tiến độ ngân sách tháng',
      budgetWarning: 'Sắp chạm ngưỡng ngân sách tháng!',
      recentTransactions: 'Giao dịch gần đây',
      viewAll: 'Xem tất cả',
      noTransactions: 'Chưa có khoản chi nào được ghi nhận.',
      deleteConfirm: 'Bạn có chắc chắn muốn xóa khoản chi này?',
      unknownCategory: 'Không xác định',
    },
    reports: {
      title: 'Báo cáo',
      subtitle: 'Phân tích chi tiêu của bạn theo thời gian.',
      thisMonth: 'Tháng này',
      lastMonth: 'Tháng trước',
      thisYear: 'Năm nay',
      customRange: 'Tùy chỉnh',
      customRangeTitle: 'Tùy chỉnh khoảng thời gian',
      fromDate: 'Từ ngày',
      toDate: 'Đến ngày',
      totalExpense: 'Tổng chi tiêu',
      largestTransaction: 'Giao dịch lớn nhất',
      mostExpensive: 'Tốn kém nhất',
      noData: 'Chưa có dữ liệu',
      trend: 'Xu hướng',
      distribution: 'Phân bổ',
      sample: 'Biểu đồ mẫu',
      trendTitle: 'Biểu đồ xu hướng',
      distributionTitle: 'Phân bổ danh mục',
      sampleTitle: 'Biểu đồ đường chi tiêu (Mẫu)',
      expense: 'Chi tiêu',
      total: 'Tổng cộng',
      detailedAnalysis: 'Phân tích chi tiết',
      noReports: 'Không có dữ liệu trong khoảng thời gian này.',
    },
    settings: {
      title: 'Cài đặt',
      subtitle: 'Tùy chỉnh cá nhân hóa và quản lý dữ liệu.',
      appearance: 'Giao diện & Cá nhân hóa',
      theme: 'Chủ đề hiển thị',
      themeLabel: 'Chủ đề hiển thị',
      light: 'Sáng',
      dark: 'Tối',
      system: 'Hệ thống',
      accentColor: 'Màu sắc đặc trưng',
      accentColorDesc: 'Chọn một màu sắc để làm nổi bật ứng dụng của bạn. Hệ thống sẽ tự động tối ưu độ tương phản.',
      accentColorSubtitle: 'Chọn một màu sắc để làm nổi bật ứng dụng của bạn. Hệ thống sẽ tự động tối ưu độ tương phản.',
      finance: 'Tài chính',
      monthlyBudget: 'Ngân sách hàng tháng',
      monthlyBudgetLabel: 'Ngân sách hàng tháng',
      budgetPlaceholder: 'Ví dụ: 10,000,000',
      monthlyBudgetPlaceholder: 'Ví dụ: 10,000,000',
      budgetSaved: 'Đã lưu ngân sách mới!',
      saving: 'Đang lưu...',
      save: 'Lưu',
      categories: 'Danh mục',
      addNew: 'Thêm mới',
      addNewCategory: 'Thêm mới',
      categoryName: 'Tên danh mục',
      icon: 'Biểu tượng',
      color: 'Màu sắc',
      saveCategory: 'Lưu danh mục',
      deleteCategoryConfirm: 'Xóa danh mục này? Các khoản chi sử dụng danh mục này sẽ hiển thị là "Không xác định" trong bảng xếp hạng.',
      noCategories: 'Chưa có danh mục nào.',
      data: 'Dữ liệu',
      dataDesc: 'Sao lưu hoặc nhập dữ liệu chi tiêu nhanh chóng qua file CSV.',
      dataSubtitle: 'Sao lưu hoặc nhập dữ liệu chi tiêu nhanh chóng qua file CSV.',
      exportCsv: 'Xuất CSV',
      exportCSV: 'Xuất CSV',
      importCsv: 'Nhập CSV',
      importCSV: 'Nhập CSV',
      importing: 'Đang nhập...',
      loggedAs: 'Đang đăng nhập với',
      loggedInAs: 'Đang đăng nhập với {email}',
      logoutDevice: 'Đăng xuất khỏi thiết bị',
      logout: 'Đăng xuất khỏi thiết bị',
      importSuccess: 'Đã nhập thành công {count} khoản chi tiêu!',
      importError: 'Có lỗi xảy ra khi nhập dữ liệu.',
      importReadError: 'Lỗi đọc file CSV',
      csvHeaderDate: 'Ngày',
      csvHeaderAmount: 'Số tiền',
      csvHeaderCategory: 'Danh mục',
      csvHeaderNote: 'Ghi chú',
    },
    forgotPassword: {
      title: 'Khôi phục mật khẩu',
      subtitle: 'Nhập email và chúng tôi sẽ gửi liên kết cho bạn.',
      emailLabel: 'Email',
      emailPlaceholder: 'nhap@email.com',
      successMessage: 'Vui lòng kiểm tra email của bạn để đặt lại mật khẩu.',
      userNotFound: 'Không tìm thấy tài khoản với email này.',
      error: 'Đã xảy ra lỗi. Vui lòng thử lại.',
      sending: 'Đang gửi...',
      sendLink: 'Gửi liên kết',
      backToLogin: 'Quay lại đăng nhập',
    }
  },
  en: {
    common: {
      loading: 'Loading...',
      save: 'Save',
      cancel: 'Cancel',
      delete: 'Delete',
      edit: 'Edit',
      add: 'Add',
      search: 'Search',
      noData: 'No results found',
      confirm: 'Confirm',
      back: 'Back',
      tryDemo: 'Try Demo Account',
      newHere: 'New here?',
      createAccount: 'Create an account',
      alreadyHaveAccount: 'Already have an account?',
      signIn: 'Sign in',
      error: 'An error occurred',
      success: 'Success',
    },
    nav: {
      dashboard: 'Dashboard',
      reports: 'Reports',
      settings: 'Settings',
      logout: 'Logout',
    },
    auth: {
      loginTitle: 'Login',
      loginSubtitle: 'Welcome back to the system.',
      registerTitle: 'Create Account',
      registerSubtitle: 'Start managing your finances today.',
      emailLabel: 'Email Address',
      passwordLabel: 'Password',
      emailPlaceholder: 'name@example.com',
      passwordPlaceholder: '••••••••',
      forgotPassword: 'Forgot Password?',
      signingIn: 'Signing in...',
      creatingAccount: 'Creating account...',
      invalidCredentials: 'Invalid email or password.',
      emailInUse: 'Email already in use.',
      passwordTooShort: 'Password must be at least 6 characters.',
      signupDisabled: 'Supabase email signups are disabled. Enable the Email provider in Supabase Auth.',
      invalidApiKey: 'The Supabase key on Vercel is incorrect. Check VITE_SUPABASE_ANON_KEY.',
      databaseSignupError: 'Supabase created the account but failed while saving user data. Check database tables/policies.',
      testCreateError: 'Cannot create test account.',
      error: 'An error occurred. Please try again.',
    },
    dashboard: {
      overview: 'Spending Overview',
      welcome: 'Welcome! Here is your financial situation.',
      quickAdd: 'Quick Record',
      amountLabel: 'Amount Spent',
      amountPlaceholder: 'e.g., 50k, 100k...',
      recorded: 'Recorded',
      categoryLabel: 'Select Category',
      newCategory: 'New',
      categoryName: 'Name...',
      dateLabel: 'Expense Date',
      noteLabel: 'Note (Optional)',
      notePlaceholder: 'Breakfast, coffee, shopping...',
      addToBatch: 'Add to list',
      batchQueueTitle: 'Transactions to save',
      batchTotal: 'Pending total',
      saveBatch: 'Save {count} transactions',
      saveTransaction: 'Save Transaction',
      saving: 'Saving...',
      thisMonth: 'This Month',
      largest: 'Largest',
      transactions: 'Transactions',
      budgetTitle: 'Monthly Budget Progress',
      budgetWarning: 'Approaching monthly budget limit!',
      recentTransactions: 'Recent Transactions',
      viewAll: 'View All',
      noTransactions: 'No expenses recorded yet.',
      deleteConfirm: 'Are you sure you want to delete this expense?',
      unknownCategory: 'Unknown',
    },
    reports: {
      title: 'Reports',
      subtitle: 'Analyze your spending over time.',
      thisMonth: 'This Month',
      lastMonth: 'Last Month',
      thisYear: 'This Year',
      customRange: 'Custom',
      customRangeTitle: 'Custom Date Range',
      fromDate: 'From Date',
      toDate: 'To Date',
      totalExpense: 'Total Expenses',
      largestTransaction: 'Largest Transaction',
      mostExpensive: 'Most Expensive',
      noData: 'No data',
      trend: 'Trend',
      distribution: 'Distribution',
      sample: 'Sample Chart',
      trendTitle: 'Trend Chart',
      distributionTitle: 'Category Distribution',
      sampleTitle: 'Spending Line Chart (Sample)',
      expense: 'Expense',
      total: 'Total',
      detailedAnalysis: 'Detailed Analysis',
      noReports: 'No data for this period.',
    },
    settings: {
      title: 'Settings',
      subtitle: 'Personalize and manage data.',
      appearance: 'Appearance & Personalization',
      theme: 'Display Theme',
      themeLabel: 'Display Theme',
      light: 'Light',
      dark: 'Dark',
      system: 'System',
      accentColor: 'Accent Color',
      accentColorDesc: 'Choose a color to highlight your app. The system will automatically optimize contrast.',
      accentColorSubtitle: 'Choose a color to highlight your app. The system will automatically optimize contrast.',
      finance: 'Finance',
      monthlyBudget: 'Monthly Budget',
      monthlyBudgetLabel: 'Monthly Budget',
      budgetPlaceholder: 'e.g., 10,000,000',
      monthlyBudgetPlaceholder: 'e.g., 10,000,000',
      budgetSaved: 'New budget saved!',
      saving: 'Saving...',
      save: 'Save',
      categories: 'Categories',
      addNew: 'Add New',
      addNewCategory: 'Add New',
      categoryName: 'Category Name',
      icon: 'Icon',
      color: 'Color',
      saveCategory: 'Save Category',
      deleteCategoryConfirm: 'Delete this category? Expenses using this category will show as "Unknown" in the rankings.',
      noCategories: 'No categories yet.',
      data: 'Data',
      dataDesc: 'Backup or import spending data quickly via CSV file.',
      dataSubtitle: 'Backup or import spending data quickly via CSV file.',
      exportCsv: 'Export CSV',
      exportCSV: 'Export CSV',
      importCsv: 'Import CSV',
      importCSV: 'Import CSV',
      importing: 'Importing...',
      loggedAs: 'Logged in as',
      loggedInAs: 'Logged in as {email}',
      logoutDevice: 'Logout from device',
      logout: 'Logout from device',
      importSuccess: 'Successfully imported {count} expenses!',
      importError: 'An error occurred during data import.',
      importReadError: 'Error reading CSV file',
      csvHeaderDate: 'Date',
      csvHeaderAmount: 'Amount',
      csvHeaderCategory: 'Category',
      csvHeaderNote: 'Note',
    },
    forgotPassword: {
      title: 'Reset Password',
      subtitle: 'Enter your email and we will send you a link.',
      emailLabel: 'Email',
      emailPlaceholder: 'name@example.com',
      successMessage: 'Please check your email to reset your password.',
      userNotFound: 'No account found with this email.',
      error: 'An error occurred. Please try again.',
      sending: 'Sending...',
      sendLink: 'Send Link',
      backToLogin: 'Back to login',
    }
  }
};

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (path: string, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem('app_lang');
    return (saved as Language) || 'vi';
  });

  useEffect(() => {
    localStorage.setItem('app_lang', language);
    document.documentElement.lang = language;
  }, [language]);

  const t = (path: string, params?: Record<string, string | number>): string => {
    const keys = path.split('.');
    let current: any = translations[language];
    
    for (const key of keys) {
      if (current && typeof current === 'object' && key in current) {
        current = current[key];
      } else {
        return path;
      }
    }
    
    let result = typeof current === 'string' ? current : path;
    
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value));
      });
    }
    
    return result;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}
