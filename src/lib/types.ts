export type Pagination = {
  total_entries: number;
  total_pages: number;
  current_page: number;
  per_page: number;
  previous_page: number;
  next_page: number;
  order?: string;
  order_asc_desc?: string;
};

export type Environment = { host: string; name: string };

export type Session = {
  authenticated: true;
  loginId: string;
  house: { id: string; name: string; shortReference: string } | null;
  contact: { id: string; name: string; accountId: string } | null;
  environment: Environment;
  expiresAt: string;
};

export type SignedOut = { authenticated: false; environment?: Environment };

export type Account = {
  id: string;
  account_name: string;
  your_reference: string | null;
  status: string;
  short_reference: string;
  legal_entity_type: string;
  country: string;
  city?: string;
  created_at: string;
  updated_at: string;
};

export type Contact = {
  id: string;
  account_id: string;
  account_name: string;
  login_id: string;
  first_name: string;
  last_name: string;
  status: string;
  email_address: string;
  your_reference: string | null;
  created_at: string;
};

export type Balance = {
  id: string;
  account_id: string;
  currency: string;
  amount: string;
  created_at: string;
  updated_at: string;
};

export type Transaction = {
  id: string;
  balance_id: string;
  account_id: string;
  currency: string;
  amount: string;
  balance_amount: string | null;
  type: 'credit' | 'debit';
  related_entity_type: string;
  related_entity_id: string;
  related_entity_short_reference: string;
  status: string;
  reason: string;
  settles_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  action: string;
};

export type Transfer = {
  id: string;
  short_reference: string;
  source_account_id: string;
  destination_account_id: string;
  currency: string;
  amount: string;
  status: string;
  reason: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  creator_account_id: string;
  creator_contact_id: string;
  unique_request_id: string | null;
};

export type Beneficiary = {
  id: string;
  /** Deprecated by Currencycloud and often null. Use beneficiaryLabel() for display. */
  name: string | null;
  bank_account_holder_name: string;
  beneficiary_company_name: string | null;
  beneficiary_country: string;
  bank_country: string;
  bank_name: string;
  currency: string;
  account_number: string | null;
  iban: string | null;
  bic_swift: string | null;
  payment_types: string[];
  default_beneficiary: string | boolean;
  beneficiary_external_reference: string | null;
  created_at: string;
  updated_at?: string;
  beneficiary_address?: string[] | string | null;
  beneficiary_city?: string | null;
  beneficiary_postcode?: string | null;
  beneficiary_state_or_province?: string | null;
  beneficiary_entity_type?: string | null;
  beneficiary_first_name?: string | null;
  beneficiary_last_name?: string | null;
  beneficiary_date_of_birth?: string | null;
  beneficiary_identification_type?: string | null;
  beneficiary_identification_value?: string | null;
  routing_code_type_1?: string | null;
  routing_code_value_1?: string | null;
  routing_code_type_2?: string | null;
  routing_code_value_2?: string | null;
  bank_address?: string[] | string | null;
  bank_account_type?: string | null;
};

export type Payment = {
  id: string;
  amount: string;
  beneficiary_id: string;
  currency: string;
  reference: string;
  reason: string;
  status: string;
  payment_type: string;
  payment_date: string;
  transferred_at: string;
  short_reference: string;
  failure_reason: string;
  created_at: string;
  updated_at: string;
  unique_request_id: string | null;
  charge_type: string | null;
};

export type FundingAccount = {
  id: string;
  account_id: string;
  account_number: string;
  account_number_type: string;
  account_holder_name: string;
  bank_name: string;
  bank_address: string;
  bank_country: string;
  currency: string;
  payment_type: string;
  routing_code: string | null;
  routing_code_type: string | null;
};

export type FundingTransaction = {
  id: string;
  amount: string;
  currency: string;
  rail: string;
  additional_information: string | null;
  value_date: string | null;
  receiving_account_number: string | null;
  receiving_account_iban: string | null;
  receiving_account_routing_code: string | null;
  sender: {
    sender_name: string | null;
    sender_address: string | null;
    sender_country: string | null;
    sender_account_number: string | null;
    sender_routing_code: string | null;
    sender_iban: string | null;
    sender_bic: string | null;
  };
};

export type TrackingEvent = {
  tracker_event_type: string;
  transaction_status: { status: string; reason: string } | null;
  from: string | null;
  to: string | null;
  last_update_time: string | null;
  sender_acknowledgement_receipt?: string | null;
};

export type TrackingInfo = {
  uetr: string;
  transaction_status: { status: string; reason: string } | null;
  initiation_time: string | null;
  completion_time: string | null;
  last_update_time: string | null;
  payment_events: TrackingEvent[];
};

export type SubmissionInfo = {
  status: string | null;
  submission_ref: string | null;
  format: string | null;
  message: string | null;
};

export type Page<T> = { rows: T[]; pagination: Pagination };
