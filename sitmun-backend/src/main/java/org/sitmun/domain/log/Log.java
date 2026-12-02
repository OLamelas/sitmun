package org.sitmun.domain.log;

import jakarta.persistence.*;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Size;
import java.util.Date;
import java.util.List;
import java.util.Objects;
import lombok.*;
import org.hibernate.annotations.NotFound;
import org.hibernate.annotations.NotFoundAction;
import org.sitmun.domain.PersistenceConstants;
import org.sitmun.domain.StoredFlagListener;
import org.sitmun.domain.application.Application;
import org.sitmun.domain.cartography.Cartography;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.territory.Territory;
import org.sitmun.domain.user.User;
import org.sitmun.infrastructure.persistence.type.list.StringListAttributeConverter;
import org.sitmun.infrastructure.persistence.type.srs.Srs;

/**
 * Usage log. A row keeps the id of the user, application, territory, task, and cartography it
 * logged after they are deleted: STM_LOG has no foreign key, and a link to a deleted item reads as
 * null.
 */
@Entity
@EntityListeners(StoredFlagListener.class)
@Table(name = "STM_LOG")
@Builder
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class Log {

  /** Unique identifier. */
  @TableGenerator(
      name = "STM_LOG_GEN",
      table = "STM_SEQUENCE",
      pkColumnName = "SEQ_NAME",
      valueColumnName = "SEQ_COUNT",
      pkColumnValue = "LOG_ID",
      allocationSize = 1)
  @Id
  @GeneratedValue(strategy = GenerationType.TABLE, generator = "STM_LOG_GEN")
  @Column(name = "LOG_ID", nullable = false)
  private Integer id;

  /** Action date. */
  @Column(name = "LOG_DATE")
  @Temporal(TemporalType.TIMESTAMP)
  private Date date;

  /** Action type. */
  @Column(name = "LOG_TYPE", length = 50)
  private String type;

  /** Originated by this user. */
  @ManyToOne
  @NotFound(action = NotFoundAction.IGNORE)
  @JoinColumn(name = "LOG_USERID", foreignKey = @ForeignKey(ConstraintMode.NO_CONSTRAINT))
  private User user;

  /** Originated by this application. */
  @ManyToOne
  @NotFound(action = NotFoundAction.IGNORE)
  @JoinColumn(name = "LOG_APPID", foreignKey = @ForeignKey(ConstraintMode.NO_CONSTRAINT))
  private Application application;

  /** Originated in this territory. */
  @ManyToOne
  @NotFound(action = NotFoundAction.IGNORE)
  @JoinColumn(name = "LOG_TERID", foreignKey = @ForeignKey(ConstraintMode.NO_CONSTRAINT))
  private Territory territory;

  /** Originated by this task. */
  @ManyToOne
  @NotFound(action = NotFoundAction.IGNORE)
  @JoinColumn(name = "LOG_TASKID", foreignKey = @ForeignKey(ConstraintMode.NO_CONSTRAINT))
  private Task task;

  /** Originated by this cartography. */
  @ManyToOne
  @NotFound(action = NotFoundAction.IGNORE)
  @JoinColumn(name = "LOG_GIID", foreignKey = @ForeignKey(ConstraintMode.NO_CONSTRAINT))
  private Cartography cartography;

  /** Counter (to add up). */
  @Column(name = "LOG_COUNT")
  private Integer counter;

  /** Territory code. */
  @Column(name = "LOG_TER", length = 250)
  @Size(max = 250)
  private String territoryCode;

  /**
   * If the log entry involves more than one territory, this field must contain a list of all the
   * territories involved.
   */
  @Column(name = "LOG_TEREXT", length = 250)
  @Convert(converter = StringListAttributeConverter.class)
  private List<String> territories;

  /** Data (or process) requested. */
  @Column(name = "LOG_DATA", length = 250)
  private String data;

  /** SRS requested. */
  @Column(name = "LOG_SRS", length = 250)
  @Size(max = 250)
  @Srs
  private String srs;

  /** Format requested. */
  @Column(name = "LOG_FORMAT", length = 250)
  @Size(max = 250)
  private String format;

  /** True if the user used the add buffer option. */
  @Column(name = "LOG_BUFFER")
  private Boolean buffer;

  /** Email where the results have been sent. */
  @Column(name = "LOG_EMAIL", length = 250)
  @Email
  private String email;

  /** Other information. */
  @Column(name = "LOG_OTHER", length = PersistenceConstants.LONG_DESCRIPTION)
  private String other;

  @Override
  public boolean equals(Object obj) {
    if (this == obj) {
      return true;
    }

    if (!(obj instanceof Log otherLog)) {
      return false;
    }

    return Objects.equals(id, otherLog.getId());
  }

  @Override
  public int hashCode() {
    return getClass().hashCode();
  }
}
