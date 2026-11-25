-- Shuda HR platform: starter letter templates (004). Placeholders: {{employee_name}} {{emp_no}} {{position}} {{department}} {{hire_date}} {{status}} {{today}} {{company_name}}
-- All templates are starting points. Review with qualified counsel before use.
insert into public.letter_templates(slug, name, category, body_html, requires_signature) values
('work-verification', 'Employment / Work Verification Letter', 'verification',
$t$<h2>Verification of Employment</h2>
<p>{{today}}</p>
<p>To Whom It May Concern:</p>
<p>This letter confirms that <strong>{{employee_name}}</strong> (Employee No. {{emp_no}}) {{status_phrase}} {{company_name}} in the position of <strong>{{position}}</strong>, beginning on {{hire_date}}.</p>
<p>This letter is provided at the employee's request and confirms employment dates and position only. Compensation details are not included unless separately authorized in writing by the employee.</p>
<p>Please direct any questions to the undersigned.</p>
<p>Sincerely,</p>
<p><br>______________________________<br>Authorized Representative<br>{{company_name}}</p>$t$, true),
('income-verification', 'Income Verification Letter', 'verification',
$t$<h2>Verification of Income</h2>
<p>{{today}}</p>
<p>To Whom It May Concern:</p>
<p>This letter confirms that <strong>{{employee_name}}</strong> (Employee No. {{emp_no}}) {{status_phrase}} {{company_name}} as <strong>{{position}}</strong> since {{hire_date}}.</p>
<p>Rate of pay: ____________________ per ____________ &nbsp; Average hours per week: __________</p>
<p>This information is released at the written request of the employee. <em>[Administrator: complete the pay figures from payroll records before signing. Verification required: confirm figures against payroll.]</em></p>
<p>Sincerely,</p>
<p><br>______________________________<br>Authorized Representative<br>{{company_name}}</p>$t$, true),
('reference-letter', 'Employment Reference Letter', 'letter',
$t$<h2>Letter of Reference</h2>
<p>{{today}}</p>
<p>To Whom It May Concern:</p>
<p>{{employee_name}} {{status_phrase}} {{company_name}} as {{position}} since {{hire_date}}.</p>
<p>[Administrator: add a factual, job-related description of duties and performance. Keep statements accurate and documented.]</p>
<p>Sincerely,</p>
<p><br>______________________________<br>Authorized Representative<br>{{company_name}}</p>$t$, true),
('direct-deposit-setup', 'Direct Deposit Setup Sheet', 'payroll',
$t$<h2>Direct Deposit Authorization</h2>
<p><strong>Employer:</strong> {{company_name}} &nbsp; <strong>Employee:</strong> {{employee_name}} ({{emp_no}})</p>
<p>I authorize {{company_name}} to deposit my net pay into the account listed below and, if needed, to correct deposit errors by reversing entries.</p>
<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%">
<tr><td>Financial institution name</td><td>&nbsp;</td></tr>
<tr><td>Account type (checking / savings)</td><td>&nbsp;</td></tr>
<tr><td>Routing number (9 digits)</td><td>&nbsp;</td></tr>
<tr><td>Account number</td><td>&nbsp;</td></tr>
</table>
<p>Attach a voided check or bank letter. Write account details on the printed or paper copy only; do not type full account numbers into messages or the JOBot assistant.</p>
<p>This authorization stays in effect until I give written notice of change.</p>
<p>Employee signature: ______________________ &nbsp; Date: ____________</p>$t$, true),
('tax-forms-cover', 'New Hire / Tax Forms Cover Letter', 'payroll',
$t$<h2>Tax and Payroll Forms</h2>
<p>{{today}}</p>
<p>{{employee_name}} ({{emp_no}}),</p>
<p>Please complete the forms that apply to your worker type and return them by the date given by management. Use the current official versions only:</p>
<ul>
<li><strong>Employees (W-2):</strong> IRS Form W-4 and your state withholding certificate, if your state requires one, plus Form I-9 (Employment Eligibility Verification) within the required time frame.</li>
<li><strong>Independent contractors (1099):</strong> IRS Form W-9.</li>
</ul>
<p>Official forms are available at irs.gov and uscis.gov. We do not supply tax advice. Contact a tax professional with questions about your withholding. <em>[Administrator: verification required of current form versions and any state-specific forms before sending.]</em></p>
<p>Sincerely,<br>{{company_name}}</p>$t$, false),
('probation-notice', 'Attendance Probation Notice', 'discipline',
$t$<h2>Notice of Attendance Probation</h2>
<p>{{today}}</p>
<p><strong>To:</strong> {{employee_name}} ({{emp_no}}) &nbsp; <strong>Position:</strong> {{position}}</p>
<p>Under {{company_name}}'s attendance policy, accumulated attendance points have reached the probation threshold. You are placed on attendance probation beginning ____________ and ending ____________.</p>
<p>During this period, additional attendance infractions will be recorded and may result in further corrective action, up to and including termination, consistent with company policy.</p>
<p>You may submit an appeal in writing through the employee portal. Your signature acknowledges receipt only and does not mean you agree with the notice.</p>
<p>Employee: ______________________ Date: ________ &nbsp;&nbsp; Management: ______________________ Date: ________</p>$t$, true),
('written-warning', 'Written Warning', 'discipline',
$t$<h2>Written Warning</h2>
<p>{{today}}</p>
<p><strong>To:</strong> {{employee_name}} ({{emp_no}})</p>
<p><strong>Reason / policy involved:</strong> ______________________________________________</p>
<p><strong>Facts (dates, times, what occurred):</strong></p>
<p>______________________________________________________________</p>
<p><strong>Expected corrective action and timeline:</strong> _______________________________</p>
<p>Further violations may lead to additional discipline, up to and including termination. You may appeal through the employee portal. Your signature acknowledges receipt only.</p>
<p>Employee: ______________________ Date: ________ &nbsp;&nbsp; Management: ______________________ Date: ________</p>$t$, true)
on conflict (slug) do nothing;
