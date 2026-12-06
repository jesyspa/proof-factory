// Frozen lookup for the positional `proving-with-pipes-next:<campaign>:m:<c>:<i>`
// format. Do not follow changes to the playable campaign order. The only
// order change while that format was in use appended Predicate.forall_em,
// so indices from both versions name the same jobs.
export const legacyOrder = new Map<string, readonly (readonly [string, string])[]>([
  ['main', [
    ['Implication', 'first_delivery deliver deliver_machine modus_ponens chain two_sockets identity keep assume build_inside compose machine_socket feed flip'],
    ['Propositional', 'trivial_truth both twice left_part either_left match_and cases match_nested explosion not_elim double_negation contradiction modus_tollens not_or_to_and_not and_not_to_not_or or_not_to_not_and excluded_middle not_not_elim by_contrapositive de_morgan iff_use and_comm_iff'],
    ['Predicate', 'specialize specialize_imp generalize forall_and forall_chain forall_split witness witness_both match_exists match_exists_build not_exists reflexive symmetric transitive substitute substitute_back congruence equation_chain forall_em'],
    ['Naturals', 'two plusTwo plusTwo_two pred pred_succ double add add_succ succ_congr zero_add succ_add add_assoc add_comm chain_equations double_eq_add mul mul_one iterate iterate_succ add_one add_eq_plus'],
    ['Data', 'negate negate_negate both unit_unique swap swap_swap curry uncurry mirror sum_cases with_default safe_pred safe_pred_three option_map distribute'],
    ['Lists', 'nums length length_nums append nil_append append_nil plus length_append append_assoc map length_map map_append map_map reverse reverse_append reverse_append_singleton reverse_reverse'],
    ['Inductive', 'next next_cycle single mirror mirror_single tree_map mirror_mirror even_four even_cases two_le_four double even_double even_half'],
    ['Records', 'origin swap step_right swap_x swap_swap run_twice count_up run_count_up'],
    ['FunctorsAndMonads', 'option_bind chain_option chain_again option_map map_then_bind append list_bind all_pairs map_id pure_bind bind_pure bind_assoc tick state_bind count_twice'],
  ]],
  ['cub-fp-2026', [
    ['workshop_wiring', 'deliver build chain identity keep compose same flip chain_equations'],
    ['workshop_numbers', 'two plusTwo plusTwo_two pred add double add_succ succ_congr zero_add'],
    ['workshop_lists', 'length append append_nil map length_map append_assoc map_append reverse reverse_append revAcc revAcc_spec fast_reverse'],
  ]],
]);
